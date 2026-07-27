import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { apiRequest } from "../lib/apiClient";
import { NIGERIAN_BANKS } from "../data/mockData";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { spacing, radius, shadows } from "../theme/spacing";
import { RecipientRow } from "../components/transfer/RecipientRow";
import { initialsOf } from "../components/transfer/initials";

// Real transfer/withdrawal history only — GET /wallet/recent-recipients and
// GET /wallet/recent-external-recipients, the same real endpoints
// ChiubaTransferScreen/OtherBankTransferScreen use for their own inline
// "Recent Recipients" section. Previously this screen's full "See all" list
// was entirely CHIUBA_RECENT_RECIPIENTS/RECENT_RECIPIENTS mock data —
// fabricated names with no relationship to anything the user had actually
// done, directly contradicting the point of a "recent recipients" screen.
type Row = { id: string; name: string; subtitle: string; accountNumber: string; bank?: string; bankCode?: string };

export function RecipientsScreen({ navigation, route }: RootStackScreenProps<"Recipients">) {
  const { type } = route.params;
  const { tokens } = useTheme();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (type === "chiuba") {
      apiRequest<{ recipients: { accountNumber: string; name: string; profileImageUrl: string | null }[] }>(
        "/wallet/recent-recipients"
      )
        .then((res) =>
          setRows(
            res.recipients.map((r) => ({
              id: r.accountNumber,
              name: r.name,
              subtitle: r.accountNumber,
              accountNumber: r.accountNumber,
            }))
          )
        )
        .catch(() => setRows([]))
        .finally(() => setLoading(false));
    } else {
      apiRequest<{ recipients: { bankCode: string; accountNumber: string; accountName: string }[] }>(
        "/wallet/recent-external-recipients"
      )
        .then((res) =>
          setRows(
            res.recipients.map((r) => {
              const bankName = NIGERIAN_BANKS.find((b) => b.code === r.bankCode)?.name;
              return {
                id: `${r.bankCode}-${r.accountNumber}`,
                name: r.accountName,
                subtitle: bankName ? `${r.accountNumber} · ${bankName}` : r.accountNumber,
                accountNumber: r.accountNumber,
                bankCode: r.bankCode,
              };
            })
          )
        )
        .catch(() => setRows([]))
        .finally(() => setLoading(false));
    }
  }, [type]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter(
      (r) => r.name.toLowerCase().includes(q) || r.accountNumber.toLowerCase().includes(q)
    );
  }, [query, rows]);

  function handleSelect(row: Row) {
    if (type === "chiuba") {
      navigation.navigate("ChiubaTransfer", {
        selectedRecipient: { name: row.name, accountNumber: row.accountNumber },
      });
    } else {
      const bankName = NIGERIAN_BANKS.find((b) => b.code === row.bankCode)?.name ?? "";
      navigation.navigate("OtherBankTransfer", {
        selectedRecipient: { name: row.name, bank: bankName, accountNumber: row.accountNumber },
      });
    }
  }

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      {/* Header */}
      <View style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 16 }}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <TouchableOpacity onPress={() => navigation.goBack()} style={{ height: 44, width: 44, alignItems: "center", justifyContent: "center" }} hitSlop={8}>
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
          <Text style={[typography.screenTitle, { fontSize: 19, color: tokens.primaryDark }]}>Recipients</Text>
          <View style={{ width: 44 }} />
        </View>
      </View>

      {/* Search bar */}
      <View style={{ paddingHorizontal: spacing.lg, paddingTop: spacing.base, paddingBottom: spacing.sm }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            backgroundColor: tokens.card,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: tokens.border,
            paddingHorizontal: spacing.base,
            paddingVertical: spacing.md - 2,
          }}
        >
          <Ionicons name="search" size={18} color={tokens.primary} />
          <TextInput
            style={[typography.cardTitle, { flex: 1, fontSize: 15, marginLeft: spacing.sm, color: tokens.textPrimary, padding: 0 }]}
            placeholder={type === "chiuba" ? "Search name or account number" : "Search name or account number"}
            placeholderTextColor={`${tokens.textSecondary}80`}
            value={query}
            onChangeText={setQuery}
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="search"
          />
          {query.length > 0 && (
            <TouchableOpacity onPress={() => setQuery("")} hitSlop={8}>
              <Ionicons name="close-circle" size={18} color={tokens.textSecondary} />
            </TouchableOpacity>
          )}
        </View>
      </View>

      {loading ? (
        <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}>
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : (
      <FlatList
        data={filtered}
        keyExtractor={(item) => item.id}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl }}
        renderItem={({ item }) => (
          <View style={[shadows.card, { backgroundColor: tokens.surface, borderRadius: radius.lg, overflow: "hidden", marginBottom: spacing.sm }]}>
            <RecipientRow
              avatarSize={48}
              initials={initialsOf(item.name)}
              name={item.name}
              subtitle={item.subtitle}
              isLast
              onPress={() => handleSelect(item)}
            />
          </View>
        )}
        ListEmptyComponent={
          <View style={{ alignItems: "center", paddingTop: spacing.xxl }}>
            <Ionicons name="time-outline" size={40} color={tokens.disabled} />
            <Text style={[typography.cardTitle, { color: tokens.textSecondary, marginTop: spacing.md }]}>
              {query ? "No recipients found" : "No recipients yet"}
            </Text>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 4, textAlign: "center" }]}>
              {query ? "Try a different search term" : "People you send money to will show up here"}
            </Text>
          </View>
        }
      />
      )}
    </SafeAreaView>
  );
}

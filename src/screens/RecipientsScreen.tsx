import { useMemo, useState } from "react";
import { FlatList, Text, TextInput, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { CHIUBA_RECENT_RECIPIENTS, RECENT_RECIPIENTS } from "../data/mockData";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { spacing, radius, shadows } from "../theme/spacing";
import { RecipientRow } from "../components/transfer/RecipientRow";
import { initialsOf } from "../components/transfer/initials";

// One shared row shape for both recipient kinds, so the list/search/empty
// state below don't need to branch on `type` — only the two spots that
// actually differ (filtering and the return-navigation payload) do.
type Row = { id: string; name: string; subtitle: string };

export function RecipientsScreen({ navigation, route }: RootStackScreenProps<"Recipients">) {
  const { type } = route.params;
  const { tokens } = useTheme();
  const [query, setQuery] = useState("");

  const rows: Row[] = useMemo(() => {
    if (type === "chiuba") {
      return CHIUBA_RECENT_RECIPIENTS.map((r) => ({
        id: r.id,
        name: r.name,
        subtitle: r.identifier.startsWith("0") ? r.identifier : `@${r.identifier}`,
      }));
    }
    return RECENT_RECIPIENTS.map((r) => ({
      id: r.id,
      name: r.name,
      subtitle: `${r.accountNumber} · ${r.bank}`,
    }));
  }, [type]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return rows;
    if (type === "chiuba") {
      return CHIUBA_RECENT_RECIPIENTS.filter(
        (r) => r.name.toLowerCase().includes(q) || r.identifier.toLowerCase().includes(q)
      ).map((r) => ({
        id: r.id,
        name: r.name,
        subtitle: r.identifier.startsWith("0") ? r.identifier : `@${r.identifier}`,
      }));
    }
    return RECENT_RECIPIENTS.filter(
      (r) =>
        r.name.toLowerCase().includes(q) ||
        r.accountNumber.includes(q) ||
        r.bank.toLowerCase().includes(q)
    ).map((r) => ({ id: r.id, name: r.name, subtitle: `${r.accountNumber} · ${r.bank}` }));
  }, [query, rows, type]);

  function handleSelect(id: string) {
    if (type === "chiuba") {
      const r = CHIUBA_RECENT_RECIPIENTS.find((x) => x.id === id);
      if (!r) return;
      // Returning to an already-mounted screen: navigate() pops back to it
      // and merges these params in, rather than pushing a new instance.
      navigation.navigate("ChiubaTransfer", {
        selectedRecipient: { name: r.name, identifier: r.identifier },
      });
    } else {
      const r = RECENT_RECIPIENTS.find((x) => x.id === id);
      if (!r) return;
      navigation.navigate("OtherBankTransfer", {
        selectedRecipient: { name: r.name, bank: r.bank, accountNumber: r.accountNumber },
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
            placeholder={
              type === "chiuba"
                ? "Search name, username or phone"
                : "Search name, account number or bank"
            }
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

      {/* Results list — each recipient in its own card (matches the existing
          BankPickerModal row treatment), so FlatList virtualizes normally
          instead of needing a single monolithic grouped-card item. */}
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
              onPress={() => handleSelect(item.id)}
            />
          </View>
        )}
        ListEmptyComponent={
          <View style={{ alignItems: "center", paddingTop: spacing.xxl }}>
            <Ionicons name="search-outline" size={40} color={tokens.disabled} />
            <Text style={[typography.cardTitle, { color: tokens.textSecondary, marginTop: spacing.md }]}>
              No recipients found
            </Text>
            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 4 }]}>
              Try a different search term
            </Text>
          </View>
        }
      />
    </SafeAreaView>
  );
}

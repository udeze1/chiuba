import { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

const FUND_TOTAL = 75000;
const CURRENT_CYCLE = 4;
const TOTAL_CYCLES = 6;
const NEXT_BONUS_CYCLE = 6;
const ESTIMATED_BONUS = 2700;

const FUND_HISTORY = [
  { cycle: 1, month: "Jan 2026", members: 10, amount: 12500 },
  { cycle: 2, month: "Feb 2026", members: 10, amount: 12500 },
  { cycle: 3, month: "Feb 2026", members: 10, amount: 12500 },
  { cycle: 4, month: "Mar 2026", members: 10, amount: 12500 },
];

const BONUS_DISTRIBUTION = [
  { cycle: 3, amount: 1800, status: "DISTRIBUTED" as const },
  { cycle: 6, amount: 2700, status: "UPCOMING" as const },
  { cycle: 10, amount: 5000, status: "LOCKED" as const },
];

type BonusStatus = "DISTRIBUTED" | "UPCOMING" | "LOCKED";

// A fixed 3-way status legend (done / upcoming / locked) — only the "done"
// state ties to the semantic success token; the rest stay distinguishable
// regardless of the selected accent theme.
function badgeStyle(status: BonusStatus, tokens: ThemeTokens) {
  switch (status) {
    case "DISTRIBUTED":
      return { bg: `${tokens.success}26`, text: tokens.success };
    case "UPCOMING":
      return { bg: `${tokens.warning}26`, text: tokens.warning };
    case "LOCKED":
      return { bg: tokens.border, text: tokens.textSecondary };
  }
}

function SectionCard({
  icon,
  title,
  expanded,
  onToggle,
  children,
  tokens,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
  tokens: ThemeTokens;
}) {
  return (
    <View
      style={{
        backgroundColor: tokens.surface,
        borderRadius: 20,
        marginBottom: 16,
        shadowColor: "#000",
        shadowOpacity: 0.05,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
        overflow: "hidden",
      }}
    >
      <TouchableOpacity
        activeOpacity={0.7}
        onPress={onToggle}
        style={{
          flexDirection: "row",
          alignItems: "center",
          padding: 20,
        }}
      >
        <Ionicons name={icon} size={20} color={tokens.primary} />
        <Text
          style={[typography.cardTitle, { flex: 1, color: tokens.textPrimary, marginLeft: 10 }]}
        >
          {title}
        </Text>
        <Ionicons
          name={expanded ? "chevron-up" : "chevron-down"}
          size={18}
          color={tokens.textSecondary}
        />
      </TouchableOpacity>

      {expanded && (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: tokens.border,
            paddingHorizontal: 20,
            paddingBottom: 20,
          }}
        >
          {children}
        </View>
      )}
    </View>
  );
}

export function EmergencyFundScreen({
  navigation,
}: RootStackScreenProps<"EmergencyFund">) {
  const { tokens } = useTheme();
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [usageExpanded, setUsageExpanded] = useState(false);
  const [bonusExpanded, setBonusExpanded] = useState(false);

  const progressPercent = (CURRENT_CYCLE / TOTAL_CYCLES) * 100;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: tokens.surface,
          borderBottomWidth: 1,
          borderBottomColor: tokens.border,
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text
          style={[typography.screenTitle, { flex: 1, textAlign: "center", fontSize: 18, color: tokens.primaryDark, marginRight: 24 }]}
        >
          Emergency Fund
        </Text>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {/* Hero */}
        <View
          style={{
            backgroundColor: tokens.surface,
            alignItems: "center",
            paddingTop: 36,
            paddingBottom: 36,
            marginBottom: 16,
          }}
        >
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
            <Ionicons name="shield-outline" size={34} color={tokens.primary} />
          </View>

          <Text
            style={[typography.display, { fontSize: 44, lineHeight: 48, color: tokens.primaryDark, letterSpacing: -1 }]}
          >
            ₦{FUND_TOTAL.toLocaleString()}
          </Text>
          <Text
            style={[typography.body, { marginTop: 8, color: tokens.textSecondary }]}
          >
            Your group safety grows every cycle.
          </Text>
        </View>

        <View style={{ paddingHorizontal: 20 }}>
          {/* Cycle Progress Card */}
          <View
            style={{
              backgroundColor: tokens.surface,
              borderRadius: 20,
              padding: 20,
              marginBottom: 16,
              shadowColor: "#000",
              shadowOpacity: 0.05,
              shadowRadius: 12,
              shadowOffset: { width: 0, height: 3 },
              elevation: 3,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", marginBottom: 12 }}>
              <Text
                style={[typography.smallLabel, { flex: 1, color: tokens.textSecondary, letterSpacing: 1 }]}
              >
                CYCLE PROGRESS
              </Text>
              <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.primary }]}>
                {CURRENT_CYCLE} of {TOTAL_CYCLES}
              </Text>
            </View>

            {/* Progress Bar */}
            <View
              style={{
                height: 8,
                backgroundColor: tokens.border,
                borderRadius: 4,
                marginBottom: 14,
              }}
            >
              <View
                style={{
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: tokens.primary,
                  width: `${progressPercent}%`,
                }}
              />
            </View>

            <Text style={[typography.body, { color: tokens.textPrimary }]}>
              Next bonus unlocks at{" "}
              <Text style={{ fontWeight: "600" }}>Cycle {NEXT_BONUS_CYCLE}</Text>
            </Text>
            <Text style={[typography.secondaryBody, { fontSize: 14, color: tokens.primary, marginTop: 4 }]}>
              Estimated bonus:{" "}
              <Text style={{ fontWeight: "600" }}>₦{ESTIMATED_BONUS.toLocaleString()}</Text>
            </Text>
          </View>

          {/* Fund History */}
          <SectionCard
            icon="time-outline"
            title="Fund History"
            expanded={historyExpanded}
            onToggle={() => setHistoryExpanded(!historyExpanded)}
            tokens={tokens}
          >
            {FUND_HISTORY.map((item, index) => {
              const isCurrent = item.cycle === CURRENT_CYCLE;
              return (
                <View
                  key={item.cycle}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingVertical: 14,
                    borderBottomWidth: index < FUND_HISTORY.length - 1 ? 1 : 0,
                    borderBottomColor: tokens.border,
                    borderLeftWidth: isCurrent ? 3 : 0,
                    borderLeftColor: tokens.primary,
                    paddingLeft: isCurrent ? 12 : 0,
                    marginLeft: isCurrent ? -12 : 0,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={[typography.cardTitle, { fontSize: 15, fontWeight: isCurrent ? "700" : "600", color: tokens.textPrimary }]}
                    >
                      Cycle {item.cycle}
                    </Text>
                    <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                      {item.month} · {item.members} members
                    </Text>
                  </View>
                  <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                    ₦{item.amount.toLocaleString()}
                  </Text>
                </View>
              );
            })}
          </SectionCard>

          {/* Fund Usage */}
          <SectionCard
            icon="pie-chart-outline"
            title="Fund Usage"
            expanded={usageExpanded}
            onToggle={() => setUsageExpanded(!usageExpanded)}
            tokens={tokens}
          >
            {[
              {
                label: "Members supported",
                sub: "2 contributions covered",
                amount: "₦15,000",
                note: null,
              },
              {
                label: "Emergency loans",
                sub: "1 loan disbursed",
                amount: "₦10,000",
                note: "Ada M. · Repaying ₦2,000/week",
              },
              {
                label: "Remaining balance",
                sub: "Available for group",
                amount: "₦75,000",
                note: null,
              },
            ].map((item, index, arr) => (
              <View
                key={item.label}
                style={{
                  flexDirection: "row",
                  alignItems: "flex-start",
                  paddingVertical: 14,
                  borderBottomWidth: index < arr.length - 1 ? 1 : 0,
                  borderBottomColor: tokens.border,
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                    {item.label}
                  </Text>
                  <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                    {item.sub}
                  </Text>
                  {item.note ? (
                    <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>
                      {item.note}
                    </Text>
                  ) : null}
                </View>
                <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                  {item.amount}
                </Text>
              </View>
            ))}
          </SectionCard>

          {/* Bonus Distribution */}
          <SectionCard
            icon="gift-outline"
            title="Bonus Distribution"
            expanded={bonusExpanded}
            onToggle={() => setBonusExpanded(!bonusExpanded)}
            tokens={tokens}
          >
            {BONUS_DISTRIBUTION.map((item, index) => {
              const badge = badgeStyle(item.status, tokens);
              return (
                <View
                  key={item.cycle}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingVertical: 14,
                    borderBottomWidth: index < BONUS_DISTRIBUTION.length - 1 ? 1 : 0,
                    borderBottomColor: tokens.border,
                  }}
                >
                  <Ionicons
                    name="trending-up"
                    size={16}
                    color={item.status === "LOCKED" ? tokens.textSecondary : tokens.primary}
                    style={{ marginRight: 10 }}
                  />
                  <Text
                    style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary, flex: 1 }]}
                  >
                    Cycle {item.cycle}
                  </Text>
                  <Text
                    style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary, marginRight: 12 }]}
                  >
                    ₦{item.amount.toLocaleString()}
                  </Text>
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingVertical: 4,
                      borderRadius: 20,
                      backgroundColor: badge.bg,
                    }}
                  >
                    <Text
                      style={[typography.smallLabel, { color: badge.text }]}
                    >
                      {item.status}
                    </Text>
                  </View>
                </View>
              );
            })}
          </SectionCard>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

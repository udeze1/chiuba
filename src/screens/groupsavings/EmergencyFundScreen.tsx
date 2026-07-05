import { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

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

function badgeStyle(status: BonusStatus) {
  switch (status) {
    case "DISTRIBUTED":
      return { bg: "#DCFCE7", text: "#15803D" };
    case "UPCOMING":
      return { bg: "#FEF3C7", text: "#B45309" };
    case "LOCKED":
      return { bg: "#F3F4F6", text: "#9CA3AF" };
  }
}

function SectionCard({
  icon,
  title,
  expanded,
  onToggle,
  children,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <View
      style={{
        backgroundColor: "#fff",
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
        <Ionicons name={icon} size={20} color="#07B33B" />
        <Text
          style={{
            flex: 1,
            fontSize: 16,
            fontWeight: "700",
            color: "#1F2937",
            marginLeft: 10,
          }}
        >
          {title}
        </Text>
        <Ionicons
          name={expanded ? "chevron-up" : "chevron-down"}
          size={18}
          color="#9CA3AF"
        />
      </TouchableOpacity>

      {expanded && (
        <View
          style={{
            borderTopWidth: 1,
            borderTopColor: "#F3F4F6",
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
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [usageExpanded, setUsageExpanded] = useState(false);
  const [bonusExpanded, setBonusExpanded] = useState(false);

  const progressPercent = (CURRENT_CYCLE / TOTAL_CYCLES) * 100;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F9FAFB" }}>
      {/* Header */}
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          paddingHorizontal: 20,
          paddingTop: 8,
          paddingBottom: 12,
          backgroundColor: "#fff",
          borderBottomWidth: 1,
          borderBottomColor: "#F3F4F6",
        }}
      >
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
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
            backgroundColor: "#fff",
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
              backgroundColor: "#EAF9EF",
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 20,
            }}
          >
            <Ionicons name="shield-outline" size={34} color="#07B33B" />
          </View>

          <Text
            style={{
              fontSize: 44,
              fontWeight: "800",
              color: "#0B5D2A",
              letterSpacing: -1,
            }}
          >
            ₦{FUND_TOTAL.toLocaleString()}
          </Text>
          <Text
            style={{
              fontSize: 15,
              color: "#6B7280",
              marginTop: 8,
            }}
          >
            Your group safety grows every cycle.
          </Text>
        </View>

        <View style={{ paddingHorizontal: 20 }}>
          {/* Cycle Progress Card */}
          <View
            style={{
              backgroundColor: "#fff",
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
                style={{
                  flex: 1,
                  fontSize: 11,
                  fontWeight: "700",
                  color: "#9CA3AF",
                  letterSpacing: 1,
                }}
              >
                CYCLE PROGRESS
              </Text>
              <Text style={{ fontSize: 14, fontWeight: "700", color: "#07B33B" }}>
                {CURRENT_CYCLE} of {TOTAL_CYCLES}
              </Text>
            </View>

            {/* Progress Bar */}
            <View
              style={{
                height: 8,
                backgroundColor: "#F3F4F6",
                borderRadius: 4,
                marginBottom: 14,
              }}
            >
              <View
                style={{
                  height: 8,
                  borderRadius: 4,
                  backgroundColor: "#07B33B",
                  width: `${progressPercent}%`,
                }}
              />
            </View>

            <Text style={{ fontSize: 15, color: "#1F2937" }}>
              Next bonus unlocks at{" "}
              <Text style={{ fontWeight: "700" }}>Cycle {NEXT_BONUS_CYCLE}</Text>
            </Text>
            <Text style={{ fontSize: 14, color: "#07B33B", marginTop: 4 }}>
              Estimated bonus:{" "}
              <Text style={{ fontWeight: "700" }}>₦{ESTIMATED_BONUS.toLocaleString()}</Text>
            </Text>
          </View>

          {/* Fund History */}
          <SectionCard
            icon="time-outline"
            title="Fund History"
            expanded={historyExpanded}
            onToggle={() => setHistoryExpanded(!historyExpanded)}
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
                    borderBottomColor: "#F3F4F6",
                    borderLeftWidth: isCurrent ? 3 : 0,
                    borderLeftColor: "#07B33B",
                    paddingLeft: isCurrent ? 12 : 0,
                    marginLeft: isCurrent ? -12 : 0,
                  }}
                >
                  <View style={{ flex: 1 }}>
                    <Text
                      style={{
                        fontSize: 15,
                        fontWeight: isCurrent ? "700" : "600",
                        color: "#1F2937",
                      }}
                    >
                      Cycle {item.cycle}
                    </Text>
                    <Text style={{ fontSize: 13, color: "#9CA3AF", marginTop: 2 }}>
                      {item.month} · {item.members} members
                    </Text>
                  </View>
                  <Text style={{ fontSize: 15, fontWeight: "700", color: "#1F2937" }}>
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
                  borderBottomColor: "#F3F4F6",
                }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ fontSize: 15, fontWeight: "600", color: "#1F2937" }}>
                    {item.label}
                  </Text>
                  <Text style={{ fontSize: 13, color: "#9CA3AF", marginTop: 2 }}>
                    {item.sub}
                  </Text>
                  {item.note ? (
                    <Text style={{ fontSize: 12, color: "#9CA3AF", marginTop: 2 }}>
                      {item.note}
                    </Text>
                  ) : null}
                </View>
                <Text style={{ fontSize: 15, fontWeight: "700", color: "#1F2937" }}>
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
          >
            {BONUS_DISTRIBUTION.map((item, index) => {
              const badge = badgeStyle(item.status);
              return (
                <View
                  key={item.cycle}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    paddingVertical: 14,
                    borderBottomWidth: index < BONUS_DISTRIBUTION.length - 1 ? 1 : 0,
                    borderBottomColor: "#F3F4F6",
                  }}
                >
                  <Ionicons
                    name="trending-up"
                    size={16}
                    color={item.status === "LOCKED" ? "#9CA3AF" : "#07B33B"}
                    style={{ marginRight: 10 }}
                  />
                  <Text
                    style={{ fontSize: 15, fontWeight: "600", color: "#1F2937", flex: 1 }}
                  >
                    Cycle {item.cycle}
                  </Text>
                  <Text
                    style={{ fontSize: 15, fontWeight: "700", color: "#1F2937", marginRight: 12 }}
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
                      style={{ fontSize: 11, fontWeight: "700", color: badge.text }}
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

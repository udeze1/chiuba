import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { radius, shadows } from "../../theme/spacing";
import { PrimaryButton } from "../../components/forms/PrimaryButton";
import { apiRequest, ApiError } from "../../lib/apiClient";

type TierLimit = { tier: number; dailyLimit: number; maxBalance: number | null };
type AccountLimits = {
  accountNumber: string;
  fullName: string | null;
  currentTier: number;
  tiers: TierLimit[];
};

function formatNaira(value: number | null): string {
  if (value === null) return "Unlimited";
  return `₦${value.toLocaleString("en-NG")}`;
}

export function AccountLimitsScreen({ navigation }: RootStackScreenProps<"AccountLimits">) {
  const { tokens } = useTheme();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<AccountLimits | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<AccountLimits>("/wallet/account-limits");
      setData(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your account limits. Check your connection.");
    } finally {
      setLoading(false);
    }
  }

  async function handleCopy() {
    if (!data) return;
    await Clipboard.setStringAsync(data.accountNumber);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  const maxTier = data ? Math.max(...data.tiers.map((t) => t.tier)) : 3;
  const isHighestTier = data ? data.currentTier >= maxTier : false;

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Account Limits</Text>
        </View>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : error || !data ? (
        <View className="flex-1 items-center justify-center px-6">
          <Text style={[typography.body, { color: tokens.error, textAlign: "center", marginBottom: 16 }]}>
            {error}
          </Text>
          <TouchableOpacity
            className="rounded-full px-6 py-3"
            activeOpacity={0.8}
            style={{ backgroundColor: tokens.primary }}
            onPress={load}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
          <View className="px-5">
            {/* Account info card */}
            <View
              className="rounded-2xl p-5 mt-2"
              style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border, ...shadows.card }}
            >
              <View className="flex-row items-center justify-between">
                <View className="flex-1">
                  <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 4 }]}>
                    Account Number
                  </Text>
                  <View className="flex-row items-center">
                    <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}>
                      {data.accountNumber}
                    </Text>
                    <TouchableOpacity className="ml-2" activeOpacity={0.7} hitSlop={8} onPress={handleCopy}>
                      <Ionicons
                        name={copied ? "checkmark" : "copy-outline"}
                        size={16}
                        color={copied ? tokens.primary : tokens.textSecondary}
                      />
                    </TouchableOpacity>
                  </View>
                  <Text style={[typography.body, { color: tokens.textPrimary, marginTop: 10 }]}>
                    {data.fullName ?? "Verified CHiUBA User"}
                  </Text>
                </View>

                {/* Shield tier badge — not a medal/ribbon */}
                <View
                  className="items-center justify-center rounded-2xl"
                  style={{ width: 64, height: 64, backgroundColor: tokens.primary }}
                >
                  <Ionicons name="shield-checkmark" size={26} color={tokens.onPrimary} />
                  <Text style={[typography.smallLabel, { color: tokens.onPrimary, marginTop: 2 }]}>
                    TIER {data.currentTier}
                  </Text>
                </View>
              </View>
            </View>

            <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 16, textAlign: "center" }]}>
              Higher tiers unlock higher transaction limits and additional features.
            </Text>

            {/* Tier Benefits */}
            <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginTop: 28, marginBottom: 12 }]}>
              Tier Benefits
            </Text>

            {data.tiers.map((t) => {
              const isCurrent = t.tier === data.currentTier;
              const isUpNext = t.tier === data.currentTier + 1;
              return (
                <View
                  key={t.tier}
                  className="rounded-2xl p-4 mb-3"
                  style={{
                    backgroundColor: isCurrent ? tokens.card : tokens.surface,
                    borderWidth: isCurrent ? 1.5 : 1,
                    borderColor: isCurrent ? tokens.primary : tokens.border,
                  }}
                >
                  <View className="flex-row items-center justify-between mb-3">
                    <Text style={[typography.cardTitle, { color: isCurrent ? tokens.primaryDark : tokens.textPrimary }]}>
                      Tier {t.tier}
                    </Text>
                    {isCurrent ? (
                      <View className="rounded-full px-3 py-1" style={{ backgroundColor: tokens.primary }}>
                        <Text style={[typography.smallLabel, { color: tokens.onPrimary }]}>Current</Text>
                      </View>
                    ) : isUpNext ? (
                      <View className="rounded-full px-3 py-1" style={{ backgroundColor: tokens.border }}>
                        <Text style={[typography.smallLabel, { color: tokens.primaryDark }]}>Up Next</Text>
                      </View>
                    ) : null}
                  </View>
                  <View className="flex-row justify-between">
                    <View>
                      <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 2 }]}>
                        Daily Limit
                      </Text>
                      <Text style={[typography.body, { color: tokens.textPrimary }]}>{formatNaira(t.dailyLimit)}</Text>
                    </View>
                    <View style={{ alignItems: "flex-end" }}>
                      <Text style={[typography.caption, { color: tokens.textSecondary, marginBottom: 2 }]}>
                        Max Balance
                      </Text>
                      <Text style={[typography.body, { color: tokens.textPrimary }]}>{formatNaira(t.maxBalance)}</Text>
                    </View>
                  </View>
                </View>
              );
            })}

            <View className="mt-4">
              {isHighestTier ? (
                <View
                  className="flex-row items-center justify-center rounded-full py-4"
                  style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
                >
                  <Ionicons name="checkmark-circle" size={20} color={tokens.primaryDark} style={{ marginRight: 8 }} />
                  <Text style={[typography.button, { color: tokens.primaryDark }]}>
                    You're on the highest tier
                  </Text>
                </View>
              ) : (
                <PrimaryButton
                  label={`Upgrade to Tier ${data.currentTier + 1}`}
                  onPress={() =>
                    navigation.navigate("ContactSupport", { topic: "Account & Profile" })
                  }
                />
              )}
            </View>
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

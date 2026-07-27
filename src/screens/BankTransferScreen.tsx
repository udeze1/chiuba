import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator, Share } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { apiRequest, ApiError } from "../lib/apiClient";

type AccountDetails = {
  accountNumber: string;
  fullName: string | null;
  provider: string | null;
  providerReference: string | null;
};

// Real, documented display name for a known provider — not fabricated. The
// backend confirms *that* a provider is assigned (accounts.provider) but has
// no display-name mapping of its own yet (VFDPaymentProvider's real bank
// name, "VFD Microfinance Bank", is generated at account-creation time and
// never persisted or returned by any route today) — this is the one place
// that real, known string lives on the frontend until that's wired through.
const PROVIDER_BANK_NAMES: Record<string, string> = {
  vfd: "VFD Microfinance Bank",
};

export function BankTransferScreen({ navigation }: RootStackScreenProps<"BankTransfer">) {
  const { tokens } = useTheme();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [data, setData] = useState<AccountDetails | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const result = await apiRequest<AccountDetails>("/wallet/account-details");
      setData(result);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your account details. Check your connection.");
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

  async function handleShare() {
    if (!data) return;
    try {
      await Share.share({
        message: `My CHiUBA account number is ${data.accountNumber}${bankName ? ` (${bankName})` : ""}${data.fullName ? ` — ${data.fullName}` : ""}. Transfer here to fund my wallet.`,
      });
    } catch {
      // User cancelled the share sheet — nothing to do
    }
  }

  const bankName = data?.provider ? PROVIDER_BANK_NAMES[data.provider] ?? data.provider.toUpperCase() : null;
  const notProvisioned = !!data && !data.provider;

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Bank Transfer</Text>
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
      ) : notProvisioned ? (
        <View className="flex-1 items-center justify-center px-8">
          <Ionicons name="time-outline" size={40} color={tokens.disabled} />
          <Text style={[typography.cardTitle, { marginTop: 16, textAlign: "center", color: tokens.textPrimary }]}>
            Your virtual account isn't ready yet
          </Text>
          <Text style={[typography.secondaryBody, { marginTop: 8, textAlign: "center", color: tokens.textSecondary }]}>
            Complete identity verification to get a dedicated account number for bank transfers.
          </Text>
        </View>
      ) : (
        <ScrollView style={{ flex: 1 }} showsVerticalScrollIndicator={false} contentContainerStyle={{ padding: 20, paddingBottom: 40 }}>
          <View
            className="rounded-2xl p-5"
            style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center py-3" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
              <View className="w-11 h-11 rounded-xl items-center justify-center mr-4" style={{ backgroundColor: tokens.card }}>
                <Ionicons name="keypad-outline" size={20} color={tokens.primary} />
              </View>
              <View className="flex-1">
                <Text style={[typography.caption, { color: tokens.textSecondary }]}>Account Number</Text>
                <Text style={[typography.display, { fontSize: 22, lineHeight: 27, color: tokens.textPrimary, marginTop: 2 }]}>
                  {data.accountNumber}
                </Text>
              </View>
            </View>

            <View className="flex-row items-center py-3" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
              <View className="w-11 h-11 rounded-xl items-center justify-center mr-4" style={{ backgroundColor: tokens.card }}>
                <Ionicons name="business-outline" size={20} color={tokens.primary} />
              </View>
              <View className="flex-1">
                <Text style={[typography.caption, { color: tokens.textSecondary }]}>Bank</Text>
                <Text style={[typography.cardTitle, { fontSize: 16, color: tokens.textPrimary, marginTop: 2 }]}>
                  {bankName}
                </Text>
              </View>
            </View>

            <View className="flex-row items-center py-3">
              <View className="w-11 h-11 rounded-xl items-center justify-center mr-4" style={{ backgroundColor: tokens.card }}>
                <Ionicons name="person-outline" size={20} color={tokens.primary} />
              </View>
              <View className="flex-1">
                <Text style={[typography.caption, { color: tokens.textSecondary }]}>Name</Text>
                <Text style={[typography.cardTitle, { fontSize: 16, color: tokens.textPrimary, marginTop: 2 }]}>
                  {data.fullName ?? "Verified CHiUBA User"}
                </Text>
              </View>
            </View>

            <View className="flex-row gap-3 mt-5">
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleCopy}
                className="flex-1 flex-row items-center justify-center rounded-full py-3.5"
                style={{ backgroundColor: tokens.card }}
              >
                <Ionicons name={copied ? "checkmark" : "copy-outline"} size={18} color={tokens.primaryDark} />
                <Text style={[typography.button, { marginLeft: 8, color: tokens.primaryDark }]}>
                  {copied ? "Copied" : "Copy Number"}
                </Text>
              </TouchableOpacity>
              <TouchableOpacity
                activeOpacity={0.8}
                onPress={handleShare}
                className="flex-1 flex-row items-center justify-center rounded-full py-3.5"
                style={{ backgroundColor: tokens.primary }}
              >
                <Ionicons name="share-social-outline" size={18} color={tokens.onPrimary} />
                <Text style={[typography.button, { marginLeft: 8, color: tokens.onPrimary }]}>Share Details</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View
            className="rounded-2xl p-5 mt-4"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
          >
            <Text style={[typography.cardTitle, { color: tokens.primaryDark, marginBottom: 14 }]}>
              Add money via bank transfer in 3 steps
            </Text>
            {[
              `Copy the account number above — ${data.accountNumber} is your CHiUBA account number.`,
              "Open the bank app you want to transfer money from.",
              `Transfer any amount to this account${bankName ? ` at ${bankName}` : ""} — it lands in your CHiUBA wallet automatically.`,
            ].map((step, i) => (
              <View key={i} className="flex-row items-start mb-3" style={i === 2 ? { marginBottom: 0 } : undefined}>
                <View className="w-6 h-6 rounded-full items-center justify-center mr-3 mt-0.5" style={{ backgroundColor: tokens.primary }}>
                  <Text style={[typography.smallLabel, { fontSize: 12, color: tokens.onPrimary }]}>{i + 1}</Text>
                </View>
                <Text style={[typography.body, { flex: 1, color: tokens.textPrimary, lineHeight: 21 }]}>{step}</Text>
              </View>
            ))}
          </View>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

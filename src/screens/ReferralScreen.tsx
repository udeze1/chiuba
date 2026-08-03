import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ActivityIndicator, Share } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import * as Clipboard from "expo-clipboard";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { apiRequest, ApiError } from "../lib/apiClient";
import { buildReferralLink } from "../lib/linkConfig";

export function ReferralScreen({ navigation }: RootStackScreenProps<"Referral">) {
  const { tokens } = useTheme();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    load();
  }, []);

  async function load() {
    setLoading(true);
    setError("");
    try {
      const data = await apiRequest<{ referralCode: string }>("/referrals/me");
      setReferralCode(data.referralCode);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't load your referral link. Check your connection.");
    } finally {
      setLoading(false);
    }
  }

  const referralLink = referralCode ? buildReferralLink(referralCode) : "";

  async function handleCopy() {
    await Clipboard.setStringAsync(referralLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleShare() {
    try {
      await Share.share({
        message: `Join me on Chiuba — sign up with my link and let's save together: ${referralLink}`,
      });
    } catch {
      // User cancelled the share sheet — nothing to do
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Invite Friends</Text>
        </View>
      </View>

      <View className="flex-1 px-5 pt-4">
        {loading ? (
          <View className="flex-1 items-center justify-center">
            <ActivityIndicator color={tokens.primary} />
          </View>
        ) : error ? (
          <View className="flex-1 items-center justify-center px-6">
            <Text style={[typography.body, { color: tokens.error, textAlign: "center", marginBottom: 16 }]}>
              {error}
            </Text>
            <TouchableOpacity
              className="rounded-2xl px-6 py-3"
              activeOpacity={0.8}
              style={{ backgroundColor: tokens.primary }}
              onPress={load}
            >
              <Text style={[typography.button, { color: tokens.onPrimary }]}>Try Again</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <View
              className="rounded-2xl p-5 items-center"
              style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
            >
              <View
                className="w-14 h-14 rounded-2xl items-center justify-center mb-4"
                style={{ backgroundColor: tokens.primary }}
              >
                <Ionicons name="gift-outline" size={26} color={tokens.onPrimary} />
              </View>
              <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary, marginBottom: 6, textAlign: "center" }]}>
                Invite friends to Chiuba
              </Text>
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, textAlign: "center", marginBottom: 20 }]}>
                Share your link — every friend who joins helps grow the community.
              </Text>

              <View
                className="w-full rounded-xl px-4 py-3 mb-4"
                style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
              >
                <Text style={[typography.label, { color: tokens.textSecondary, marginBottom: 4 }]}>Your code</Text>
                <Text style={[typography.cardTitle, { fontSize: 20, color: tokens.primaryDark, letterSpacing: 1 }]}>
                  {referralCode}
                </Text>
              </View>

              <View className="w-full flex-row gap-3">
                <TouchableOpacity
                  className="flex-1 rounded-full py-4 items-center flex-row justify-center"
                  activeOpacity={0.7}
                  style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
                  onPress={handleCopy}
                >
                  <Ionicons
                    name={copied ? "checkmark" : "copy-outline"}
                    size={18}
                    color={copied ? tokens.primary : tokens.textPrimary}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={[typography.button, { color: copied ? tokens.primary : tokens.textPrimary }]}>
                    {copied ? "Copied!" : "Copy Link"}
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  className="flex-1 rounded-full py-4 items-center flex-row justify-center"
                  activeOpacity={0.8}
                  style={{ backgroundColor: tokens.primary }}
                  onPress={handleShare}
                >
                  <Ionicons name="share-social-outline" size={18} color={tokens.onPrimary} style={{ marginRight: 6 }} />
                  <Text style={[typography.button, { color: tokens.onPrimary }]}>Share</Text>
                </TouchableOpacity>
              </View>
            </View>
          </>
        )}
      </View>
    </SafeAreaView>
  );
}

import { useEffect, useState } from "react";
import { View, Text, TouchableOpacity, ScrollView, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";

type AccountDetails = { accountNumber: string; provider: string | null };
type ExternalRecipient = { bankCode: string; accountNumber: string; accountName: string };

// CHiUBA has no saved-beneficiary or card-storage backend — by design, no
// card/PAN data is stored anywhere at all (see CLAUDE.md's Transfers &
// Payments entry: the app is VFD-account-based, not card-based), and every
// withdrawal verifies the destination bank account fresh via
// paymentProvider.nameEnquiry() rather than trusting a saved record. The
// previous version of this screen showed a fabricated "GTBank ●●●●●●3456 ·
// John Doe" account and a fake Visa card with dead "Link"/"Add"/"Remove"
// buttons — none of that reflects a real, buildable-now capability. This
// version shows what's actually real: the one CHiUBA account that receives
// money in, and a real history of external accounts money has actually been
// sent out to.
export function LinkedAccountsScreen({
  navigation,
}: RootStackScreenProps<"LinkedAccounts">) {
  const { tokens } = useTheme();
  const [account, setAccount] = useState<AccountDetails | null>(null);
  const [recentAccounts, setRecentAccounts] = useState<ExternalRecipient[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      apiRequest<AccountDetails>("/wallet/account-details").catch(() => null),
      apiRequest<{ recipients: ExternalRecipient[] }>("/wallet/recent-external-recipients")
        .then((res) => res.recipients)
        .catch(() => []),
    ]).then(([acc, recipients]) => {
      setAccount(acc);
      setRecentAccounts(recipients);
      setLoading(false);
    });
  }, []);

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text
          style={[typography.screenTitle, { color: tokens.textPrimary, marginLeft: 16 }]}
        >
          Linked Accounts
        </Text>
      </View>

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : (
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        <View className="px-5 pt-2">
          {/* Your CHiUBA account — the real, single account that receives money */}
          <Text
            style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 12 }]}
          >
            Your Chiuba Account
          </Text>

          {account?.provider ? (
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => navigation.navigate("BankTransfer")}
              className="rounded-2xl p-4 mb-6 flex-row items-center"
              style={{ borderWidth: 1, borderColor: tokens.border, backgroundColor: tokens.surface }}
            >
              <View
                className="h-12 w-12 rounded-full items-center justify-center mr-3"
                style={{ backgroundColor: tokens.card }}
              >
                <Ionicons name="business" size={22} color={tokens.primary} />
              </View>
              <View className="flex-1">
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
                  {account.accountNumber}
                </Text>
                <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>
                  Share this to receive money into Chiuba
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} />
            </TouchableOpacity>
          ) : (
            <View
              className="rounded-2xl p-4 mb-6"
              style={{ borderWidth: 1, borderColor: tokens.border, backgroundColor: tokens.card }}
            >
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]}>
                Complete identity verification to get your dedicated Chiuba account number.
              </Text>
            </View>
          )}

          {/* Divider */}
          <View
            className="mb-6"
            style={{ height: 1, backgroundColor: tokens.border }}
          />

          {/* Real withdrawal history — not saved/linked, just past usage */}
          <Text
            style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 4 }]}
          >
            Recent Withdrawal Accounts
          </Text>
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginBottom: 16 }]}>
            For your safety, Chiuba verifies your bank details fresh every time you withdraw — accounts aren't saved for one-tap reuse.
          </Text>

          {recentAccounts.length === 0 ? (
            <View
              className="rounded-2xl p-5 items-center"
              style={{ borderWidth: 1, borderColor: tokens.border, borderStyle: "dashed" }}
            >
              <Ionicons name="business-outline" size={26} color={tokens.textSecondary} />
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 8, textAlign: "center" }]}>
                Accounts you've withdrawn to will show up here
              </Text>
            </View>
          ) : (
            recentAccounts.map((acc) => (
              <View
                key={`${acc.bankCode}-${acc.accountNumber}`}
                className="rounded-2xl p-4 mb-3 flex-row items-center"
                style={{ borderWidth: 1, borderColor: tokens.border }}
              >
                <View
                  className="h-12 w-12 rounded-full items-center justify-center mr-3"
                  style={{ backgroundColor: tokens.card }}
                >
                  <Ionicons name="business-outline" size={20} color={tokens.primary} />
                </View>
                <View className="flex-1">
                  <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
                    {acc.accountName}
                  </Text>
                  <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>
                    {acc.accountNumber}
                  </Text>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>
      )}
    </SafeAreaView>
  );
}

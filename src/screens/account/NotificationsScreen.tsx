import { useEffect, useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Switch,
  ActivityIndicator,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";

// The 11 categories here map 1:1 onto the real NotificationCategory enum
// the backend's Decision Engine already gates every push/SMS/email send
// against (notificationDecisionEngine.ts's isChannelEnabled()) — this
// screen previously toggled fake local state with no backend connection at
// all. Each switch now persists immediately via PATCH
// /notifications/preferences (no separate "Save" step — a toggle IS the
// save, same as every other real settings screen in this app).
type Category =
  | "group_contributions" | "payouts" | "group_activity" | "low_balance"
  | "transaction_alerts" | "security_alerts" | "monthly_statements" | "receipts"
  | "promotions" | "account_verification" | "support_updates";

type NotifToggleProps = {
  title: string;
  subtitle?: string;
  value: boolean;
  saving: boolean;
  locked?: boolean;
  onToggle: (val: boolean) => void;
  tokens: ThemeTokens;
};

function NotifToggle({ title, subtitle, value, saving, locked, onToggle, tokens }: NotifToggleProps) {
  return (
    <View className="flex-row items-center py-4">
      <View className="flex-1">
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{title}</Text>
        {subtitle ? (
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>{subtitle}</Text>
        ) : null}
      </View>
      {saving ? (
        <ActivityIndicator color={tokens.primary} />
      ) : (
        <Switch
          value={value}
          onValueChange={onToggle}
          disabled={locked}
          trackColor={{ false: tokens.disabled, true: tokens.primary }}
          thumbColor="#FFFFFF"
        />
      )}
    </View>
  );
}

export function NotificationsScreen({
  navigation,
}: RootStackScreenProps<"Notifications">) {
  const { tokens } = useTheme();
  const [preferences, setPreferences] = useState<Record<Category, boolean> | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingCategory, setSavingCategory] = useState<Category | null>(null);

  useEffect(() => {
    apiRequest<{ preferences: Record<Category, boolean> }>("/notifications/preferences")
      .then((res) => setPreferences(res.preferences))
      .catch((err) => console.error("[NOTIFICATIONS] Failed to load preferences:", (err as Error).message))
      .finally(() => setLoading(false));
  }, []);

  async function handleToggle(category: Category, enabled: boolean) {
    if (!preferences) return;
    const previous = preferences[category];
    setPreferences({ ...preferences, [category]: enabled });
    setSavingCategory(category);
    try {
      await apiRequest("/notifications/preferences", { method: "PATCH", body: { category, enabled } });
    } catch (err) {
      setPreferences((p) => (p ? { ...p, [category]: previous } : p));
      const message = err instanceof ApiError ? err.message : "Couldn't update this setting. Check your connection and try again.";
      Alert.alert("Update failed", message);
    } finally {
      setSavingCategory(null);
    }
  }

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
        <View className="flex-1 items-center mr-6">
          <Text
            style={[typography.screenTitle, { color: tokens.primaryDark }]}
          >
            Notifications
          </Text>
        </View>
      </View>

      {loading || !preferences ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={tokens.primary} />
        </View>
      ) : (
      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {/* Group Savings */}
        <View className="px-5">
          <Text
            style={[typography.cardTitle, { color: tokens.primaryDark, marginTop: 8, marginBottom: 4 }]}
          >
            Group Savings
          </Text>
          <NotifToggle
            title="Group Contributions"
            subtitle="Reminders for upcoming contributions"
            value={preferences.group_contributions}
            saving={savingCategory === "group_contributions"}
            onToggle={(v) => handleToggle("group_contributions", v)}
            tokens={tokens}
          />
          <NotifToggle
            title="Payouts"
            subtitle="When you receive money"
            value={preferences.payouts}
            saving={savingCategory === "payouts"}
            onToggle={(v) => handleToggle("payouts", v)}
            tokens={tokens}
          />
          <NotifToggle
            title="Group Activity"
            subtitle="Member joins, payments, group updates"
            value={preferences.group_activity}
            saving={savingCategory === "group_activity"}
            onToggle={(v) => handleToggle("group_activity", v)}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        {/* Wallet & Transactions */}
        <View className="px-5">
          <Text
            style={[typography.cardTitle, { color: tokens.primaryDark, marginTop: 8, marginBottom: 4 }]}
          >
            Wallet & Transactions
          </Text>
          <NotifToggle
            title="Low Balance"
            subtitle="When your balance is insufficient"
            value={preferences.low_balance}
            saving={savingCategory === "low_balance"}
            onToggle={(v) => handleToggle("low_balance", v)}
            tokens={tokens}
          />
          <NotifToggle
            title="Transaction Alerts"
            subtitle="Deposits, transfers, payments"
            value={preferences.transaction_alerts}
            saving={savingCategory === "transaction_alerts"}
            onToggle={(v) => handleToggle("transaction_alerts", v)}
            tokens={tokens}
          />
          <NotifToggle
            title="Receipts"
            value={preferences.receipts}
            saving={savingCategory === "receipts"}
            onToggle={(v) => handleToggle("receipts", v)}
            tokens={tokens}
          />
          <NotifToggle
            title="Monthly Statements"
            value={preferences.monthly_statements}
            saving={savingCategory === "monthly_statements"}
            onToggle={(v) => handleToggle("monthly_statements", v)}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        {/* Account & Security */}
        <View className="px-5">
          <Text
            style={[typography.cardTitle, { color: tokens.primaryDark, marginTop: 8, marginBottom: 4 }]}
          >
            Account & Security
          </Text>
          <NotifToggle
            title="Security Alerts"
            subtitle="Always on — suspicious activity, sign-ins, freezes"
            value={preferences.security_alerts}
            locked
            saving={savingCategory === "security_alerts"}
            onToggle={(v) => handleToggle("security_alerts", v)}
            tokens={tokens}
          />
          <NotifToggle
            title="Account & Verification"
            subtitle="KYC status, identity checks, account tier"
            value={preferences.account_verification}
            saving={savingCategory === "account_verification"}
            onToggle={(v) => handleToggle("account_verification", v)}
            tokens={tokens}
          />
          <NotifToggle
            title="Support Updates"
            subtitle="Replies and updates on your support tickets"
            value={preferences.support_updates}
            saving={savingCategory === "support_updates"}
            onToggle={(v) => handleToggle("support_updates", v)}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        {/* Other */}
        <View className="px-5">
          <Text
            style={[typography.cardTitle, { color: tokens.primaryDark, marginTop: 8, marginBottom: 4 }]}
          >
            Other
          </Text>
          <NotifToggle
            title="Promotions"
            subtitle="Offers, announcements, product news"
            value={preferences.promotions}
            saving={savingCategory === "promotions"}
            onToggle={(v) => handleToggle("promotions", v)}
            tokens={tokens}
          />
        </View>
      </ScrollView>
      )}
    </SafeAreaView>
  );
}

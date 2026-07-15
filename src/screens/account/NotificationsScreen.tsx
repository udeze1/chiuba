import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  Switch,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

type NotifToggleProps = {
  title: string;
  subtitle?: string;
  value: boolean;
  onToggle: (val: boolean) => void;
  tokens: ThemeTokens;
};

function NotifToggle({ title, subtitle, value, onToggle, tokens }: NotifToggleProps) {
  return (
    <View className="flex-row items-center py-4">
      <View className="flex-1">
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{title}</Text>
        {subtitle ? (
          <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>{subtitle}</Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onToggle}
        trackColor={{ false: tokens.disabled, true: tokens.primary }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

export function NotificationsScreen({
  navigation,
}: RootStackScreenProps<"Notifications">) {
  const { tokens } = useTheme();

  const [groupContributions, setGroupContributions] = useState(true);
  const [payouts, setPayouts] = useState(true);
  const [groupActivity, setGroupActivity] = useState(true);
  const [lowBalance, setLowBalance] = useState(true);

  const [transactionAlerts, setTransactionAlerts] = useState(true);
  const [securityAlerts, setSecurityAlerts] = useState(true);
  const [accountVerification, setAccountVerification] = useState(true);
  const [supportUpdates, setSupportUpdates] = useState(true);

  const [monthlyStatements, setMonthlyStatements] = useState(false);
  const [receipts, setReceipts] = useState(true);
  const [promotions, setPromotions] = useState(false);

  const handleSave = () => {
    Alert.alert("Preferences Saved", "Your notification preferences have been updated.");
  };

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

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 40 }}
      >
        {/* Push Notifications */}
        <View className="px-5">
          <Text
            style={[typography.cardTitle, { color: tokens.primaryDark, marginTop: 8, marginBottom: 4 }]}
          >
            Push Notifications
          </Text>
          <NotifToggle
            title="Group Contributions"
            subtitle="Reminders for upcoming contributions"
            value={groupContributions}
            onToggle={setGroupContributions}
            tokens={tokens}
          />
          <NotifToggle
            title="Payouts"
            subtitle="When you receive money"
            value={payouts}
            onToggle={setPayouts}
            tokens={tokens}
          />
          <NotifToggle
            title="Group Activity"
            subtitle="Member joins, payments, chat"
            value={groupActivity}
            onToggle={setGroupActivity}
            tokens={tokens}
          />
          <NotifToggle
            title="Low Balance"
            subtitle="When balance is insufficient"
            value={lowBalance}
            onToggle={setLowBalance}
            tokens={tokens}
          />
          <NotifToggle
            title="Account & Verification"
            subtitle="KYC status, identity checks, account tier"
            value={accountVerification}
            onToggle={setAccountVerification}
            tokens={tokens}
          />
          <NotifToggle
            title="Support Updates"
            subtitle="Replies and updates on your support tickets"
            value={supportUpdates}
            onToggle={setSupportUpdates}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        {/* SMS Notifications */}
        <View className="px-5">
          <Text
            style={[typography.cardTitle, { color: tokens.primaryDark, marginTop: 8, marginBottom: 4 }]}
          >
            SMS Notifications
          </Text>
          <NotifToggle
            title="Transaction Alerts"
            value={transactionAlerts}
            onToggle={setTransactionAlerts}
            tokens={tokens}
          />
          <NotifToggle
            title="Security Alerts"
            value={securityAlerts}
            onToggle={setSecurityAlerts}
            tokens={tokens}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: tokens.border }}
        />

        {/* Email Notifications */}
        <View className="px-5">
          <Text
            style={[typography.cardTitle, { color: tokens.primaryDark, marginTop: 8, marginBottom: 4 }]}
          >
            Email Notifications
          </Text>
          <NotifToggle
            title="Monthly Statements"
            value={monthlyStatements}
            onToggle={setMonthlyStatements}
            tokens={tokens}
          />
          <NotifToggle
            title="Receipts"
            value={receipts}
            onToggle={setReceipts}
            tokens={tokens}
          />
          <NotifToggle
            title="Promotions"
            value={promotions}
            onToggle={setPromotions}
            tokens={tokens}
          />
        </View>

        {/* Save Button */}
        <View className="px-5 mt-6">
          <TouchableOpacity
            onPress={handleSave}
            activeOpacity={0.8}
            className="rounded-full py-4 items-center"
            style={{ backgroundColor: tokens.primary }}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>
              Save Preferences
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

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

type NotifToggleProps = {
  title: string;
  subtitle?: string;
  value: boolean;
  onToggle: (val: boolean) => void;
};

function NotifToggle({ title, subtitle, value, onToggle }: NotifToggleProps) {
  return (
    <View className="flex-row items-center py-4">
      <View className="flex-1">
        <Text
          className="text-[16px] font-bold"
          style={{ color: "#1F2937" }}
        >
          {title}
        </Text>
        {subtitle ? (
          <Text
            className="text-[13px] mt-0.5"
            style={{ color: "#6B7280" }}
          >
            {subtitle}
          </Text>
        ) : null}
      </View>
      <Switch
        value={value}
        onValueChange={onToggle}
        trackColor={{ false: "#E5E7EB", true: "#07B33B" }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

export function NotificationsScreen({
  navigation,
}: RootStackScreenProps<"Notifications">) {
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
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          activeOpacity={0.7}
          hitSlop={8}
        >
          <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text
            className="text-xl font-bold"
            style={{ color: "#0B5D2A" }}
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
            className="text-[16px] font-bold mt-2 mb-1"
            style={{ color: "#0B5D2A" }}
          >
            Push Notifications
          </Text>
          <NotifToggle
            title="Group Contributions"
            subtitle="Reminders for upcoming contributions"
            value={groupContributions}
            onToggle={setGroupContributions}
          />
          <NotifToggle
            title="Payouts"
            subtitle="When you receive money"
            value={payouts}
            onToggle={setPayouts}
          />
          <NotifToggle
            title="Group Activity"
            subtitle="Member joins, payments, chat"
            value={groupActivity}
            onToggle={setGroupActivity}
          />
          <NotifToggle
            title="Low Balance"
            subtitle="When balance is insufficient"
            value={lowBalance}
            onToggle={setLowBalance}
          />
          <NotifToggle
            title="Account & Verification"
            subtitle="KYC status, identity checks, account tier"
            value={accountVerification}
            onToggle={setAccountVerification}
          />
          <NotifToggle
            title="Support Updates"
            subtitle="Replies and updates on your support tickets"
            value={supportUpdates}
            onToggle={setSupportUpdates}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: "#D4F0DD" }}
        />

        {/* SMS Notifications */}
        <View className="px-5">
          <Text
            className="text-[16px] font-bold mt-2 mb-1"
            style={{ color: "#0B5D2A" }}
          >
            SMS Notifications
          </Text>
          <NotifToggle
            title="Transaction Alerts"
            value={transactionAlerts}
            onToggle={setTransactionAlerts}
          />
          <NotifToggle
            title="Security Alerts"
            value={securityAlerts}
            onToggle={setSecurityAlerts}
          />
        </View>

        <View
          className="mx-5 my-2"
          style={{ height: 1, backgroundColor: "#D4F0DD" }}
        />

        {/* Email Notifications */}
        <View className="px-5">
          <Text
            className="text-[16px] font-bold mt-2 mb-1"
            style={{ color: "#0B5D2A" }}
          >
            Email Notifications
          </Text>
          <NotifToggle
            title="Monthly Statements"
            value={monthlyStatements}
            onToggle={setMonthlyStatements}
          />
          <NotifToggle
            title="Receipts"
            value={receipts}
            onToggle={setReceipts}
          />
          <NotifToggle
            title="Promotions"
            value={promotions}
            onToggle={setPromotions}
          />
        </View>

        {/* Save Button */}
        <View className="px-5 mt-6">
          <TouchableOpacity
            onPress={handleSave}
            activeOpacity={0.8}
            className="rounded-2xl py-4 items-center"
            style={{ backgroundColor: "#07B33B" }}
          >
            <Text className="text-[17px] font-bold text-white">
              Save Preferences
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

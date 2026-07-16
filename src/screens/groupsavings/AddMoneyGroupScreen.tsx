import { useState, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { WALLET_BALANCE } from "../../data/groupSavingsData";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { generateIdempotencyKey } from "../../lib/idempotency";

const QUICK_AMOUNTS = [1000, 2000, 5000, 10000, 20000, 50000];

const CONTRIBUTION_AMOUNT = 5000;
const NEXT_DEBIT_DATE = "Mar 31, 2026";
const NEXT_DEBIT_WEEK = 8;
const GROUP_NAME = "Ogbete Market Traders";
const LINKED_BANK = "Zenith Bank  ••••1234";

export function AddMoneyGroupScreen({
  navigation,
}: RootStackScreenProps<"AddMoneyGroup">) {
  const { tokens } = useTheme();
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef(generateIdempotencyKey());

  const isBalanceLow = WALLET_BALANCE < CONTRIBUTION_AMOUNT;
  const resolvedAmount = selectedAmount ?? (customAmount ? parseInt(customAmount.replace(/,/g, ""), 10) : 0);

  const handleAmountSelect = (amt: number) => {
    setSelectedAmount(amt);
    setCustomAmount("");
  };

  const handleCustomChange = (text: string) => {
    const cleaned = text.replace(/[^0-9]/g, "");
    setCustomAmount(cleaned);
    setSelectedAmount(null);
  };

  async function submitDeposit() {
    setSubmitting(true);
    try {
      await apiRequest("/wallet/deposit", {
        method: "POST",
        body: { amount: resolvedAmount, idempotencyKey: idempotencyKey.current },
      });
      Alert.alert("Money Added", `₦${resolvedAmount.toLocaleString()} has been added to your wallet.`, [
        { text: "OK", onPress: () => navigation.goBack() },
      ]);
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't complete this top-up. Check your connection and try again.";
      Alert.alert("Top-up Failed", message);
    } finally {
      setSubmitting(false);
    }
  }

  const handleAddMoney = () => {
    if (!resolvedAmount || resolvedAmount < 100) {
      Alert.alert("Enter amount", "Please enter a valid amount to add.");
      return;
    }
    idempotencyKey.current = generateIdempotencyKey();
    Alert.alert(
      "Confirm Top-up",
      `Add ₦${resolvedAmount.toLocaleString()} to your CHiUBA wallet from ${LINKED_BANK}?`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Confirm", onPress: submitDeposit },
      ]
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 20,
            paddingTop: 8,
            paddingBottom: 14,
            backgroundColor: tokens.surface,
            borderBottomWidth: 1,
            borderBottomColor: tokens.border,
          }}
        >
          <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
            <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
          </TouchableOpacity>
          <Text
            style={[typography.screenTitle, { flex: 1, textAlign: "center", fontSize: 18, color: tokens.primaryDark, marginRight: 24 }]}
          >
            Add Money
          </Text>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Wallet Balance Card */}
          <View
            style={{
              backgroundColor: tokens.primary,
              borderRadius: 20,
              padding: 20,
              marginBottom: 16,
            }}
          >
            <Text style={[typography.label, { color: tokens.onPrimary, opacity: 0.8 }]}>
              CHiUBA Wallet Balance
            </Text>
            <Text style={[typography.display, { fontSize: 36, lineHeight: 40, color: tokens.onPrimary, marginTop: 4 }]}>
              ₦{WALLET_BALANCE.toLocaleString()}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 10 }}>
              <View
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 20,
                  backgroundColor: isBalanceLow ? `${tokens.warning}33` : `${tokens.onPrimary}33`,
                }}
              >
                <Text
                  style={[typography.smallLabel, { fontSize: 12, color: isBalanceLow ? tokens.warning : tokens.onPrimary }]}
                >
                  {isBalanceLow ? "⚠ Low balance" : "✓ Sufficient for next debit"}
                </Text>
              </View>
            </View>
          </View>

          {/* Auto-debit Reminder */}
          <View
            style={{
              backgroundColor: isBalanceLow ? `${tokens.warning}1A` : tokens.card,
              borderRadius: 16,
              padding: 16,
              marginBottom: 24,
              borderWidth: 1,
              borderColor: isBalanceLow ? `${tokens.warning}4D` : tokens.border,
              flexDirection: "row",
              alignItems: "flex-start",
            }}
          >
            <Ionicons
              name="calendar-outline"
              size={20}
              color={isBalanceLow ? tokens.warning : tokens.primary}
              style={{ marginRight: 12, marginTop: 2 }}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={[typography.cardTitle, { fontSize: 14, color: isBalanceLow ? tokens.textPrimary : tokens.primaryDark }]}
              >
                {isBalanceLow
                  ? `Top up before ${NEXT_DEBIT_DATE}`
                  : `You're set for Week ${NEXT_DEBIT_WEEK}`}
              </Text>
              <Text
                style={[typography.secondaryBody, { color: isBalanceLow ? tokens.warning : tokens.primary, marginTop: 3 }]}
              >
                ₦{CONTRIBUTION_AMOUNT.toLocaleString()} auto-debit · {NEXT_DEBIT_DATE}
              </Text>
              <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>
                {GROUP_NAME}
              </Text>
            </View>
          </View>

          {/* Amount Label */}
          <Text
            style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 14 }]}
          >
            How much do you want to add?
          </Text>

          {/* Quick Amount Grid */}
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 10,
              marginBottom: 16,
            }}
          >
            {QUICK_AMOUNTS.map((amt) => {
              const isSelected = selectedAmount === amt;
              return (
                <TouchableOpacity
                  key={amt}
                  activeOpacity={0.7}
                  onPress={() => handleAmountSelect(amt)}
                  style={{
                    width: "30.5%",
                    paddingVertical: 14,
                    borderRadius: 14,
                    alignItems: "center",
                    backgroundColor: isSelected ? tokens.card : tokens.surface,
                    borderWidth: 1.5,
                    borderColor: isSelected ? tokens.primary : tokens.border,
                  }}
                >
                  <Text
                    style={[typography.cardTitle, { fontSize: 14, color: isSelected ? tokens.primary : tokens.textPrimary }]}
                  >
                    ₦{amt.toLocaleString()}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Custom Amount */}
          <View
            style={{
              backgroundColor: tokens.surface,
              borderRadius: 14,
              borderWidth: 1.5,
              borderColor: customAmount ? tokens.primary : tokens.border,
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 16,
              paddingVertical: 14,
              marginBottom: 24,
            }}
          >
            <Text style={[typography.cardTitle, { color: tokens.textSecondary, marginRight: 6 }]}>
              ₦
            </Text>
            <TextInput
              placeholder="Enter custom amount"
              placeholderTextColor={tokens.textSecondary}
              keyboardType="numeric"
              value={customAmount ? parseInt(customAmount).toLocaleString() : ""}
              onChangeText={handleCustomChange}
              style={[typography.body, { flex: 1, color: tokens.textPrimary }]}
            />
          </View>

          {/* From Account */}
          <Text
            style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 12 }]}
          >
            From
          </Text>
          <TouchableOpacity
            activeOpacity={0.7}
            style={{
              backgroundColor: tokens.surface,
              borderRadius: 16,
              borderWidth: 1,
              borderColor: tokens.border,
              flexDirection: "row",
              alignItems: "center",
              padding: 16,
              marginBottom: 32,
            }}
          >
            <View
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                backgroundColor: tokens.card,
                alignItems: "center",
                justifyContent: "center",
                marginRight: 14,
              }}
            >
              <Ionicons name="card-outline" size={20} color={tokens.primary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                {LINKED_BANK}
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                Linked bank account
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color={tokens.textSecondary} />
          </TouchableOpacity>

          {/* Add Money Button */}
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleAddMoney}
            disabled={submitting}
            style={{
              backgroundColor: resolvedAmount >= 100 ? tokens.primary : tokens.disabled,
              borderRadius: 18,
              paddingVertical: 17,
              alignItems: "center",
              marginBottom: 16,
              opacity: submitting ? 0.7 : 1,
            }}
          >
            {submitting ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text
                style={[typography.button, { fontSize: 17, color: resolvedAmount >= 100 ? tokens.onPrimary : tokens.textSecondary }]}
              >
                {resolvedAmount >= 100
                  ? `Add ₦${resolvedAmount.toLocaleString()}`
                  : "Add Money"}
              </Text>
            )}
          </TouchableOpacity>

          {/* Disclaimer */}
          <View style={{ alignItems: "center", paddingHorizontal: 8 }}>
            <Text style={[typography.caption, { textAlign: "center", lineHeight: 18, color: tokens.textSecondary }]}>
              Funds will be credited to your CHiUBA wallet instantly.
            </Text>
            <Text style={[typography.caption, { textAlign: "center", lineHeight: 18, marginTop: 2, color: tokens.textSecondary }]}>
              Your ₦{CONTRIBUTION_AMOUNT.toLocaleString()} contribution will be auto-debited on {NEXT_DEBIT_DATE}. No action needed.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

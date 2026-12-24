import { useState, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { InlineBanner } from "../../components/bills/InlineBanner";
import { PaymentModal } from "../../components/bills/PaymentModal";
import { BOOKMAKERS, BETTING_AMOUNTS } from "../../data/billsData";
import type { Bookmaker } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";
import { isAuthorisationCancelled } from "../../lib/transactionAuth";
import { describePaymentError, resolvePostPaymentBalance } from "../../lib/billErrors";
import { generateIdempotencyKey } from "../../lib/idempotency";
import { useWalletBalance } from "../../hooks/useWalletBalance";
import { usePrivacy } from "../../theme/PrivacyProvider";

const MIN_ACCOUNT_ID_LENGTH = 6;

type BillPaymentResult = {
  reference: string;
  newBalance?: number;
};

export function BettingScreen({ navigation }: RootStackScreenProps<"Betting">) {
  const { tokens } = useTheme();
  const { balance, refetch: refetchBalance } = useWalletBalance();
  const { hideStats, setHideStats } = usePrivacy();
  const [selectedBookmaker, setSelectedBookmaker] = useState<Bookmaker>(BOOKMAKERS[2]);
  const [accountId, setAccountId] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [showBookmakerPicker, setShowBookmakerPicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"warning" | "error">("warning");
  const idempotencyKey = useRef(generateIdempotencyKey());

  const amount = selectedAmount || Number(customAmount) || 0;
  const accountIdValid = accountId.length >= MIN_ACCOUNT_ID_LENGTH;
  const canPay = amount > 0 && accountIdValid;

  function openPayment() {
    if (!canPay) return;
    setErrorMessage(null);
    idempotencyKey.current = generateIdempotencyKey();
    setShowPayModal(true);
  }

  async function handlePay() {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await apiRequest<BillPaymentResult>("/utilities/bill", {
        method: "POST",
        authorise: { purpose: "bill", title: "You are paying", amountLabel: "₦" + Number(amount).toLocaleString("en-NG"), subtitle: selectedBookmaker.name },
        body: {
          billType: "betting",
          customerId: accountId,
          customerName: selectedBookmaker.name,
          amount,
          idempotencyKey: idempotencyKey.current,
        },
      });
      setShowPayModal(false);
      navigation.navigate("PaymentSuccess", {
        serviceName: selectedBookmaker.name,
        serviceType: "betting",
        recipientLabel: "Account ID",
        recipientValue: accountId,
        amount,
        newBalance: await resolvePostPaymentBalance(result.newBalance, refetchBalance, balance),
        reference: result.reference,
      });
    } catch (err) {
      if (isAuthorisationCancelled(err)) return;                  // the customer backed out of the approval: nothing was sent, nothing to report
      const { tone, message } = describePaymentError(err);
      setErrorTone(tone);
      setErrorMessage(message);
      refetchBalance();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View className="px-5 pt-4 pb-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
          <TouchableOpacity onPress={() => navigation.goBack()} className="flex-row items-center">
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
            <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.primaryDark }]}>
              Betting
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => navigation.navigate("MainTabs", { screen: "Activity", params: { initialFilter: "bills_utilities" } })}
          >
            <Text style={[typography.button, { color: tokens.primary }]}>History</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1 px-5"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: 16, paddingBottom: 16 }}
        >
          {errorMessage && <InlineBanner tone={errorTone} message={errorMessage} />}

          {/* Bookmaker Selector */}
          <Text style={[typography.screenTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Select Bookmaker
          </Text>
          <TouchableOpacity
            className="flex-row items-center justify-between rounded-2xl px-5 py-4 mb-5"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
            onPress={() => setShowBookmakerPicker(!showBookmakerPicker)}
          >
            <View className="flex-row items-center">
              {/* Bookmaker brand color — not app theme, so its text stays a
                  literal white for guaranteed readability. */}
              <View
                className="h-14 w-14 rounded-xl items-center justify-center mr-4"
                style={{ backgroundColor: selectedBookmaker.color }}
              >
                <Text style={[typography.cardTitle, { fontSize: 18, color: "#fff" }]}>
                  {selectedBookmaker.name.slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>
                {selectedBookmaker.name}
              </Text>
            </View>
            <Ionicons name="chevron-down" size={20} color={tokens.textSecondary} />
          </TouchableOpacity>

          {showBookmakerPicker && (
            <View
              className="rounded-2xl mb-6 overflow-hidden"
              style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
            >
              {BOOKMAKERS.map((bk, i) => (
                <TouchableOpacity
                  key={bk.id}
                  className="flex-row items-center px-5 py-4"
                  style={{
                    borderBottomWidth: i < BOOKMAKERS.length - 1 ? 1 : 0,
                    borderBottomColor: tokens.border,
                    backgroundColor: selectedBookmaker.id === bk.id ? tokens.card : undefined,
                  }}
                  onPress={() => {
                    setSelectedBookmaker(bk);
                    setShowBookmakerPicker(false);
                  }}
                >
                  <View
                    className="h-14 w-14 rounded-xl items-center justify-center mr-4"
                    style={{ backgroundColor: bk.color }}
                  >
                    <Text style={[typography.cardTitle, { fontSize: 18, color: "#fff" }]}>
                      {bk.name.slice(0, 2).toUpperCase()}
                    </Text>
                  </View>
                  <Text style={[typography.screenTitle, { flex: 1, color: tokens.textPrimary }]}>
                    {bk.name}
                  </Text>
                  {selectedBookmaker.id === bk.id && (
                    <Ionicons name="checkmark-circle" size={24} color={tokens.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Account ID */}
          <Text style={[typography.screenTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Wallet / Account ID
          </Text>
          <View className="flex-row items-center rounded-2xl px-5 py-4 mb-2" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: accountId && !accountIdValid ? tokens.error : tokens.border }}>
            <TextInput
              className="flex-1"
              style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}
              placeholder="Enter your account ID"
              placeholderTextColor={tokens.textSecondary}
              keyboardType="number-pad"
              value={accountId}
              onChangeText={setAccountId}
              maxLength={12}
            />
            <Ionicons name="person-outline" size={22} color={tokens.textSecondary} />
          </View>
          {accountId.length > 0 && !accountIdValid ? (
            <Text style={[typography.caption, { marginBottom: 8, color: tokens.error }]}>
              Account IDs are usually {MIN_ACCOUNT_ID_LENGTH}+ digits.
            </Text>
          ) : (
            <Text style={[typography.caption, { marginBottom: 8, color: tokens.textSecondary }]}>
              Double-check this ID — betting wallet top-ups can't be reversed once confirmed.
            </Text>
          )}

          {/* Amount + Pay */}
          <View className="flex-row items-center gap-3 mb-5 mt-4">
            <View className="flex-1 flex-row items-center rounded-2xl px-5 py-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              <Text style={[typography.cardTitle, { fontSize: 18, marginRight: 8, color: tokens.textSecondary }]}>₦</Text>
              <TextInput
                className="flex-1"
                style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}
                placeholder="Enter amount"
                placeholderTextColor={tokens.textSecondary}
                keyboardType="number-pad"
                value={customAmount}
                onChangeText={(text) => {
                  setCustomAmount(text.replace(/\D/g, ""));
                  setSelectedAmount(null);
                }}
              />
            </View>
            <TouchableOpacity
              className="rounded-full px-8 py-4"
              style={{ backgroundColor: canPay ? tokens.primary : tokens.disabled }}
              onPress={openPayment}
              activeOpacity={canPay ? 0.8 : 1}
            >
              <Text style={[typography.button, { color: canPay ? tokens.onPrimary : tokens.textSecondary }]}>
                Pay
              </Text>
            </TouchableOpacity>
          </View>

          {/* Quick Amount Chips */}
          <View className="flex-row gap-3">
            {BETTING_AMOUNTS.map((amt) => {
              const isSelected = selectedAmount === amt;
              return (
                <TouchableOpacity
                  key={amt}
                  className="flex-1 py-3.5 rounded-2xl items-center"
                  style={{
                    borderWidth: 2,
                    backgroundColor: isSelected ? tokens.primary : tokens.surface,
                    borderColor: isSelected ? tokens.primary : tokens.border,
                  }}
                  onPress={() => {
                    setSelectedAmount(amt);
                    setCustomAmount("");
                  }}
                  activeOpacity={0.7}
                >
                  <Text style={[typography.screenTitle, { color: isSelected ? tokens.onPrimary : tokens.textPrimary }]}>
                    ₦{amt.toLocaleString()}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[typography.body, { marginTop: 16, color: tokens.textSecondary }]}>
            Enter amount or select quick amount
          </Text>

          {/* Wallet Balance — hide/show toggle uses the same shared privacy
              state and "•••• " masking as PersonalProfileScreen's
              "Hide stats" control. */}
          <View className="mt-4 rounded-2xl px-5 py-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
            <View className="flex-row items-center">
              <Ionicons name="wallet" size={22} color={tokens.primary} />
              <Text style={[typography.body, { marginLeft: 12, color: tokens.textSecondary }]}>Wallet Balance</Text>
            </View>
            <View className="flex-row items-center">
              <Text style={[typography.cardTitle, { fontSize: 18, marginRight: 10, color: tokens.textPrimary }]}>
                {hideStats ? "••••" : balance == null ? "Loading…" : `₦${balance.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
              </Text>
              <TouchableOpacity onPress={() => setHideStats(!hideStats)} hitSlop={8}>
                <Ionicons name={hideStats ? "eye-off-outline" : "eye-outline"} size={16} color={tokens.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <PaymentModal
        visible={showPayModal}
        onClose={() => setShowPayModal(false)}
        onPay={handlePay}
        submitting={submitting}
        amount={amount}
        balance={balance}
        details={[
          { label: "Bookmaker", value: selectedBookmaker.name },
          { label: "Account ID", value: accountId },
          { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
        ]}
      />
    </SafeAreaView>
  );
}

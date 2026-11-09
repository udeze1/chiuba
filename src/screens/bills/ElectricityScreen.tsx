import { useRef, useState } from "react";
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
import { ELECTRICITY_PROVIDERS, ELECTRICITY_AMOUNTS } from "../../data/billsData";
import type { ElectricityProvider, MeterType } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";
import { isAuthorisationCancelled } from "../../lib/transactionAuth";
import { describePaymentError, resolvePostPaymentBalance } from "../../lib/billErrors";
import { generateIdempotencyKey } from "../../lib/idempotency";
import { useWalletBalance } from "../../hooks/useWalletBalance";
import { usePrivacy } from "../../theme/PrivacyProvider";

const MIN_METER_LENGTH = 10;

type BillPaymentResult = {
  reference: string;
  newBalance?: number;
};

export function ElectricityScreen({ navigation }: RootStackScreenProps<"Electricity">) {
  const { tokens } = useTheme();
  const { balance, refetch: refetchBalance } = useWalletBalance();
  const { hideStats, setHideStats } = usePrivacy();
  const [selectedProvider, setSelectedProvider] = useState<ElectricityProvider>(ELECTRICITY_PROVIDERS[0]);
  const [meterType, setMeterType] = useState<MeterType>("prepaid");
  const [meterNumber, setMeterNumber] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [showProviderPicker, setShowProviderPicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"warning" | "error">("warning");
  const idempotencyKey = useRef(generateIdempotencyKey());

  const amount = selectedAmount || Number(customAmount) || 0;
  const meterValid = meterNumber.length >= MIN_METER_LENGTH;
  const canPay = amount > 0 && meterValid;

  function payButtonLabel(): string {
    if (!meterNumber) return "Enter meter number";
    if (!meterValid) return "Meter number looks too short";
    if (amount <= 0) return "Select or enter an amount";
    return `Pay ₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
  }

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
        authorise: { purpose: "bill", title: "You are paying", amountLabel: "₦" + Number(amount).toLocaleString("en-NG"), subtitle: selectedProvider.fullName },
        body: {
          billType: "electricity",
          customerId: meterNumber,
          customerName: `${selectedProvider.fullName} — ${meterType === "prepaid" ? "Prepaid" : "Postpaid"}`,
          amount,
          idempotencyKey: idempotencyKey.current,
        },
      });
      setShowPayModal(false);
      navigation.navigate("PaymentSuccess", {
        serviceName: `${selectedProvider.name} Electricity`,
        serviceType: "electricity",
        recipientLabel: "Meter Number",
        recipientValue: meterNumber,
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
            <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.primaryDark }]}>Electricity</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => navigation.navigate("MainTabs", { screen: "Activity", params: { initialFilter: "bills_utilities" } })}
          >
            <Text style={[typography.button, { color: tokens.primary }]}>History</Text>
          </TouchableOpacity>
        </View>

        <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 20 }}>
          {errorMessage && (
            <View className="px-5 pt-5">
              <InlineBanner tone={errorTone} message={errorMessage} />
            </View>
          )}

          {/* Provider */}
          <View className="mx-5 mt-5 rounded-2xl p-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
            <Text style={[typography.sectionTitle, { marginBottom: 12, color: tokens.textPrimary }]}>Select Provider</Text>
            <TouchableOpacity
              className="flex-row items-center justify-between rounded-2xl px-4 py-3.5"
              style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
              onPress={() => setShowProviderPicker(!showProviderPicker)}
            >
              <View className="flex-row items-center flex-1">
                <View className="h-11 w-11 rounded-full items-center justify-center mr-3" style={{ backgroundColor: selectedProvider.color }}>
                  <Text style={[typography.cardTitle, { fontSize: 14, color: "#fff" }]}>{selectedProvider.name}</Text>
                </View>
                <View className="flex-1">
                  <Text style={[typography.cardTitle, { fontSize: 17, color: tokens.textPrimary }]}>{selectedProvider.name}</Text>
                  <Text style={[typography.secondaryBody, { color: tokens.textSecondary }]} numberOfLines={1}>{selectedProvider.fullName}</Text>
                </View>
              </View>
              <Ionicons name="chevron-down" size={20} color={tokens.textSecondary} />
            </TouchableOpacity>

            {showProviderPicker && (
              <View className="mt-3 rounded-2xl overflow-hidden" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
                {ELECTRICITY_PROVIDERS.map((prov, i) => (
                  <TouchableOpacity
                    key={prov.id}
                    className="flex-row items-center px-4 py-3.5"
                    style={{
                      borderBottomWidth: i < ELECTRICITY_PROVIDERS.length - 1 ? 1 : 0,
                      borderBottomColor: tokens.border,
                      backgroundColor: selectedProvider.id === prov.id ? tokens.primaryLight : undefined,
                    }}
                    onPress={() => {
                      setSelectedProvider(prov);
                      setShowProviderPicker(false);
                    }}
                  >
                    <View className="h-10 w-10 rounded-full items-center justify-center mr-3" style={{ backgroundColor: prov.color }}>
                      <Text style={[typography.cardTitle, { fontSize: 13, color: "#fff" }]}>{prov.name}</Text>
                    </View>
                    <Text style={[typography.body, { flex: 1, color: tokens.textPrimary }]} numberOfLines={1}>{prov.fullName}</Text>
                    {selectedProvider.id === prov.id && <Ionicons name="checkmark-circle" size={22} color={tokens.primary} />}
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Meter Type */}
            <Text style={[typography.sectionTitle, { marginTop: 20, marginBottom: 12, color: tokens.textPrimary }]}>Meter Type</Text>
            <View className="flex-row rounded-2xl p-1" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              {(["prepaid", "postpaid"] as MeterType[]).map((type) => {
                const isSelected = meterType === type;
                return (
                  <TouchableOpacity
                    key={type}
                    className="flex-1 items-center py-3 rounded-xl"
                    style={{ backgroundColor: isSelected ? tokens.primary : "transparent" }}
                    onPress={() => setMeterType(type)}
                    activeOpacity={0.7}
                  >
                    <Text style={[typography.button, { color: isSelected ? tokens.onPrimary : tokens.textSecondary }]}>
                      {type === "prepaid" ? "Prepaid" : "Postpaid"}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {/* Meter Number */}
            <Text style={[typography.sectionTitle, { marginTop: 20, marginBottom: 12, color: tokens.textPrimary }]}>Meter Number</Text>
            <View className="flex-row items-center rounded-2xl px-4 py-3.5" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: meterNumber && !meterValid ? tokens.error : tokens.border }}>
              <TextInput
                className="flex-1"
                style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}
                placeholder="Enter meter number"
                placeholderTextColor={tokens.textSecondary}
                keyboardType="number-pad"
                value={meterNumber}
                onChangeText={(text) => setMeterNumber(text.replace(/\D/g, ""))}
                maxLength={13}
              />
              <Ionicons name="flash-outline" size={22} color={tokens.textSecondary} />
            </View>
            {meterNumber.length > 0 && !meterValid ? (
              <Text style={[typography.caption, { marginTop: 8, color: tokens.error }]}>
                Meter numbers are usually {MIN_METER_LENGTH}+ digits — double-check and try again.
              </Text>
            ) : (
              <Text style={[typography.caption, { marginTop: 8, color: tokens.textSecondary }]}>
                Bill payments can't be reversed once confirmed — please confirm this is correct.
              </Text>
            )}
          </View>

          {/* Amount */}
          <View className="mx-5 mt-4 rounded-2xl p-5" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
            <Text style={[typography.sectionTitle, { marginBottom: 16, color: tokens.textPrimary }]}>Select Amount</Text>
            <View className="flex-row flex-wrap" style={{ gap: 10 }}>
              {ELECTRICITY_AMOUNTS.map((amt) => {
                const isSelected = selectedAmount === amt;
                return (
                  <TouchableOpacity
                    key={amt}
                    className="rounded-2xl py-4 items-center"
                    style={{ width: "31%", backgroundColor: isSelected ? tokens.primary : tokens.card, borderWidth: isSelected ? 0 : 1, borderColor: tokens.border }}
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

            <View className="flex-row items-center rounded-2xl px-4 py-3.5 mt-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              <Text style={[typography.screenTitle, { marginRight: 8, color: tokens.textSecondary }]}>₦</Text>
              <TextInput
                className="flex-1"
                style={[typography.screenTitle, { color: tokens.textPrimary }]}
                placeholder="Enter a different amount"
                placeholderTextColor={tokens.textSecondary}
                keyboardType="number-pad"
                value={customAmount}
                onChangeText={(text) => {
                  setCustomAmount(text.replace(/\D/g, ""));
                  setSelectedAmount(null);
                }}
              />
            </View>
          </View>

          {/* Wallet Balance — hide/show toggle uses the same shared privacy
              state and "•••• " masking as PersonalProfileScreen's
              "Hide stats" control. */}
          <View className="mx-5 mt-4 rounded-2xl px-5 py-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}>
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

        <View className="px-5 pb-6 pt-3" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
          <TouchableOpacity
            className="rounded-full py-4 items-center"
            style={{
              backgroundColor: canPay ? tokens.primary : tokens.disabled,
              ...(canPay ? { shadowColor: tokens.primary, shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 } : {}),
            }}
            onPress={openPayment}
            activeOpacity={canPay ? 0.8 : 1}
          >
            <Text style={[typography.button, { color: canPay ? tokens.onPrimary : tokens.textSecondary }]}>
              {payButtonLabel()}
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      <PaymentModal
        visible={showPayModal}
        onClose={() => setShowPayModal(false)}
        onPay={handlePay}
        submitting={submitting}
        amount={amount}
        balance={balance}
        details={[
          { label: "Provider", value: selectedProvider.fullName },
          { label: "Meter Type", value: meterType === "prepaid" ? "Prepaid" : "Postpaid" },
          { label: "Meter Number", value: meterNumber },
          { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
        ]}
      />
    </SafeAreaView>
  );
}

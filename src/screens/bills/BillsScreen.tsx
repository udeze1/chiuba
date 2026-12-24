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
import { BILL_CATEGORIES, BILL_PROVIDERS } from "../../data/billsData";
import type { BillProvider } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";
import { isAuthorisationCancelled } from "../../lib/transactionAuth";
import { describePaymentError, resolvePostPaymentBalance } from "../../lib/billErrors";
import { generateIdempotencyKey } from "../../lib/idempotency";
import { useWalletBalance } from "../../hooks/useWalletBalance";
import { usePrivacy } from "../../theme/PrivacyProvider";

type BillPaymentResult = {
  reference: string;
  newBalance?: number;
};

const MIN_CUSTOMER_ID_LENGTH = 5;

export function BillsScreen({ navigation }: RootStackScreenProps<"Bills">) {
  const { tokens } = useTheme();
  const { balance, refetch: refetchBalance } = useWalletBalance();
  const { hideStats, setHideStats } = usePrivacy();
  const [selectedCategory, setSelectedCategory] = useState(BILL_CATEGORIES[0]);
  const [selectedProvider, setSelectedProvider] = useState<BillProvider | null>(null);
  const [customerNumber, setCustomerNumber] = useState("");
  const [customAmount, setCustomAmount] = useState("");
  const [showProviderPicker, setShowProviderPicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"warning" | "error">("warning");
  const idempotencyKey = useRef(generateIdempotencyKey());

  const providers = BILL_PROVIDERS.filter((p) => p.categoryId === selectedCategory.id);
  const amount = Number(customAmount) || 0;
  const customerIdValid = customerNumber.length >= MIN_CUSTOMER_ID_LENGTH;
  const canPay = amount > 0 && customerIdValid && selectedProvider;

  function openPayment() {
    if (!canPay) return;
    setErrorMessage(null);
    idempotencyKey.current = generateIdempotencyKey();
    setShowPayModal(true);
  }

  function selectCategory(cat: typeof BILL_CATEGORIES[number]) {
    setSelectedCategory(cat);
    setSelectedProvider(null);
    setShowProviderPicker(false);
  }

  async function handlePay() {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await apiRequest<BillPaymentResult>("/utilities/bill", {
        method: "POST",
        authorise: { purpose: "bill", title: "You are paying", amountLabel: "₦" + Number(amount).toLocaleString("en-NG"), subtitle: selectedProvider!.name },
        body: {
          billType: selectedCategory.id,
          customerId: customerNumber,
          customerName: selectedProvider!.name,
          amount,
          idempotencyKey: idempotencyKey.current,
        },
      });
      setShowPayModal(false);
      navigation.navigate("PaymentSuccess", {
        serviceName: `${selectedCategory.name} - ${selectedProvider!.name}`,
        serviceType: "bills",
        recipientLabel: "Customer Number",
        recipientValue: customerNumber,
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
            <Ionicons name="arrow-back" size={28} color={tokens.textPrimary} />
            <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.primaryDark }]}>Bills</Text>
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

          {/* Category Selector */}
          <Text style={[typography.sectionTitle, { marginBottom: 16, color: tokens.textPrimary }]}>
            Select Category
          </Text>
          <View className="flex-row gap-3 mb-8">
            {BILL_CATEGORIES.map((cat) => {
              const isSelected = selectedCategory.id === cat.id;
              return (
                <TouchableOpacity
                  key={cat.id}
                  className="flex-1 items-center py-4 rounded-2xl"
                  style={{
                    borderWidth: 2,
                    backgroundColor: isSelected ? tokens.card : tokens.surface,
                    borderColor: isSelected ? tokens.primary : tokens.border,
                  }}
                  onPress={() => selectCategory(cat)}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name={cat.icon as keyof typeof Ionicons.glyphMap}
                    size={28}
                    color={isSelected ? tokens.primary : tokens.textSecondary}
                  />
                  <Text style={[typography.smallLabel, { fontSize: 13, marginTop: 8, color: isSelected ? tokens.primaryDark : tokens.textSecondary }]}>
                    {cat.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Provider Selector */}
          <Text style={[typography.sectionTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Select Provider
          </Text>
          <TouchableOpacity
            className="flex-row items-center justify-between rounded-2xl px-5 py-4 mb-5"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
            onPress={() => providers.length > 0 && setShowProviderPicker(!showProviderPicker)}
            activeOpacity={providers.length > 0 ? 0.7 : 1}
          >
            <Text
              style={[typography.body, { fontWeight: selectedProvider ? "600" : "400", color: selectedProvider ? tokens.textPrimary : tokens.textSecondary }]}
            >
              {selectedProvider?.name || "Choose a provider"}
            </Text>
            <Ionicons name="chevron-down" size={20} color={tokens.textSecondary} />
          </TouchableOpacity>

          {showProviderPicker && (
            <View
              className="rounded-2xl mb-5 overflow-hidden"
              style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
            >
              {providers.map((prov, i) => (
                <TouchableOpacity
                  key={prov.id}
                  className="flex-row items-center justify-between px-5 py-4"
                  style={{
                    borderBottomWidth: i < providers.length - 1 ? 1 : 0,
                    borderBottomColor: tokens.border,
                    backgroundColor: selectedProvider?.id === prov.id ? tokens.card : undefined,
                  }}
                  onPress={() => {
                    setSelectedProvider(prov);
                    setShowProviderPicker(false);
                  }}
                >
                  <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}>
                    {prov.name}
                  </Text>
                  {selectedProvider?.id === prov.id && (
                    <Ionicons name="checkmark-circle" size={22} color={tokens.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          )}

          {providers.length === 0 && (
            <View className="items-center rounded-2xl px-5 py-8 mb-5" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              <Ionicons name="construct-outline" size={32} color={tokens.textSecondary} />
              <Text style={[typography.cardTitle, { marginTop: 12, color: tokens.textPrimary }]}>
                No {selectedCategory.name.toLowerCase()} providers yet
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 4, textAlign: "center", color: tokens.textSecondary }]}>
                We're adding more billers soon. Try another category for now.
              </Text>
            </View>
          )}

          {/* Customer Number */}
          <Text style={[typography.sectionTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Customer Number
          </Text>
          <View className="flex-row items-center rounded-2xl px-5 py-4 mb-2" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: customerNumber && !customerIdValid ? tokens.error : tokens.border }}>
            <TextInput
              className="flex-1"
              style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}
              placeholder="Enter customer number"
              placeholderTextColor={tokens.textSecondary}
              keyboardType="number-pad"
              value={customerNumber}
              onChangeText={setCustomerNumber}
              maxLength={13}
            />
            <Ionicons name="document-text-outline" size={22} color={tokens.textSecondary} />
          </View>
          {customerNumber.length > 0 && !customerIdValid && (
            <Text style={[typography.caption, { marginBottom: 8, color: tokens.error }]}>
              Customer numbers are usually {MIN_CUSTOMER_ID_LENGTH}+ digits.
            </Text>
          )}

          {/* Amount + Pay */}
          <View className="flex-row items-center gap-3 mt-6">
            <View className="flex-1 flex-row items-center rounded-2xl px-5 py-4" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              <Text style={[typography.cardTitle, { fontSize: 18, marginRight: 8, color: tokens.textSecondary }]}>₦</Text>
              <TextInput
                className="flex-1"
                style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}
                placeholder="Enter amount"
                placeholderTextColor={tokens.textSecondary}
                keyboardType="number-pad"
                value={customAmount}
                onChangeText={(text) => setCustomAmount(text.replace(/\D/g, ""))}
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

          <Text style={[typography.secondaryBody, { marginTop: 12, color: tokens.textSecondary }]}>
            Enter the amount to pay your bill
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

      {selectedProvider && (
        <PaymentModal
          visible={showPayModal}
          onClose={() => setShowPayModal(false)}
          onPay={handlePay}
          submitting={submitting}
          amount={amount}
          balance={balance}
          details={[
            { label: "Category", value: selectedCategory.name },
            { label: "Provider", value: selectedProvider.name },
            { label: "Customer Number", value: customerNumber },
            { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
          ]}
        />
      )}
    </SafeAreaView>
  );
}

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
import { TV_PROVIDERS, TV_PACKAGES } from "../../data/billsData";
import type { TvProvider, TvPackage } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest } from "../../lib/apiClient";
import { isAuthorisationCancelled } from "../../lib/transactionAuth";
import { describePaymentError, resolvePostPaymentBalance } from "../../lib/billErrors";
import { generateIdempotencyKey } from "../../lib/idempotency";
import { useWalletBalance } from "../../hooks/useWalletBalance";
import { usePrivacy } from "../../theme/PrivacyProvider";

// Provider brand colors — a legend, not a theme accent, same convention as
// NETWORKS/BOOKMAKERS elsewhere in this module.
const PROVIDER_COLORS: Record<string, string> = {
  dstv: "#1565C0",
  gotv: "#2E7D32",
  startimes: "#E53935",
};

const MIN_IUC_LENGTH = 10;

type BillPaymentResult = {
  reference: string;
  newBalance?: number;
};

export function TvScreen({ navigation }: RootStackScreenProps<"Tv">) {
  const { tokens } = useTheme();
  const { balance, refetch: refetchBalance } = useWalletBalance();
  const { hideStats, setHideStats } = usePrivacy();
  const [selectedProvider, setSelectedProvider] = useState<TvProvider>(TV_PROVIDERS[0]);
  const [selectedPackage, setSelectedPackage] = useState<TvPackage | null>(null);
  const [iucNumber, setIucNumber] = useState("");
  const [showProviderPicker, setShowProviderPicker] = useState(false);
  const [showPackagePicker, setShowPackagePicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"warning" | "error">("warning");
  const idempotencyKey = useRef(generateIdempotencyKey());

  const packages = TV_PACKAGES.filter((p) => p.providerId === selectedProvider.id);
  const amount = selectedPackage?.price || 0;
  const iucValid = iucNumber.length >= MIN_IUC_LENGTH;
  const canPay = amount > 0 && iucValid;

  function openPayment() {
    if (!canPay) return;
    setErrorMessage(null);
    idempotencyKey.current = generateIdempotencyKey();
    setShowPayModal(true);
  }

  function payButtonLabel(): string {
    if (!selectedPackage) return "Select a package";
    if (!iucNumber) return "Enter smart card / IUC number";
    if (!iucValid) return "IUC number looks too short";
    return `Pay ₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`;
  }

  async function handlePay() {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await apiRequest<BillPaymentResult>("/utilities/bill", {
        method: "POST",
        authorise: { purpose: "bill", title: "You are paying", amountLabel: "₦" + Number(amount).toLocaleString("en-NG"), subtitle: selectedProvider.name },
        body: {
          billType: "cable_tv",
          customerId: iucNumber,
          customerName: `${selectedProvider.name} - ${selectedPackage!.name}`,
          amount,
          idempotencyKey: idempotencyKey.current,
        },
      });
      setShowPayModal(false);
      navigation.navigate("PaymentSuccess", {
        serviceName: `${selectedProvider.name} - ${selectedPackage!.name}`,
        serviceType: "tv",
        recipientLabel: "IUC Number",
        recipientValue: iucNumber,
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
            <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.primaryDark }]}>TV</Text>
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

          {/* Provider Selector */}
          <Text style={[typography.sectionTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Select Provider
          </Text>
          <TouchableOpacity
            className="flex-row items-center justify-between rounded-2xl px-5 py-4 mb-5"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
            onPress={() => {
              setShowProviderPicker(!showProviderPicker);
              setShowPackagePicker(false);
            }}
          >
            <View className="flex-row items-center">
              <View className="h-12 w-12 rounded-xl items-center justify-center mr-3" style={{ backgroundColor: PROVIDER_COLORS[selectedProvider.id] ?? tokens.primary }}>
                <Text style={[typography.cardTitle, { fontSize: 14, color: "#fff" }]}>{selectedProvider.name.slice(0, 2).toUpperCase()}</Text>
              </View>
              <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}>
                {selectedProvider.name}
              </Text>
            </View>
            <Ionicons name="chevron-down" size={20} color={tokens.textSecondary} />
          </TouchableOpacity>

          {showProviderPicker && (
            <View
              className="rounded-2xl mb-5 overflow-hidden"
              style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
            >
              {TV_PROVIDERS.map((prov, i) => (
                <TouchableOpacity
                  key={prov.id}
                  className="flex-row items-center px-5 py-4"
                  style={{
                    borderBottomWidth: i < TV_PROVIDERS.length - 1 ? 1 : 0,
                    borderBottomColor: tokens.border,
                    backgroundColor: selectedProvider.id === prov.id ? tokens.card : undefined,
                  }}
                  onPress={() => {
                    setSelectedProvider(prov);
                    setSelectedPackage(null);
                    setShowProviderPicker(false);
                  }}
                >
                  <View className="h-12 w-12 rounded-xl items-center justify-center mr-4" style={{ backgroundColor: PROVIDER_COLORS[prov.id] ?? tokens.primary }}>
                    <Text style={[typography.cardTitle, { fontSize: 14, color: "#fff" }]}>{prov.name.slice(0, 2).toUpperCase()}</Text>
                  </View>
                  <Text style={[typography.cardTitle, { fontSize: 18, flex: 1, color: tokens.textPrimary }]}>
                    {prov.name}
                  </Text>
                  {selectedProvider.id === prov.id && (
                    <Ionicons name="checkmark-circle" size={22} color={tokens.primary} />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Package Selector */}
          <Text style={[typography.sectionTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Select Package
          </Text>
          <TouchableOpacity
            className="flex-row items-center justify-between rounded-2xl px-5 py-4 mb-5"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
            onPress={() => {
              setShowPackagePicker(!showPackagePicker);
              setShowProviderPicker(false);
            }}
          >
            <Text
              style={[typography.body, { fontWeight: selectedPackage ? "600" : "400", color: selectedPackage ? tokens.textPrimary : tokens.textSecondary }]}
            >
              {selectedPackage ? `${selectedPackage.name} — ₦${selectedPackage.price.toLocaleString()}` : "Choose a package"}
            </Text>
            <Ionicons name="chevron-down" size={20} color={tokens.textSecondary} />
          </TouchableOpacity>

          {showPackagePicker && (
            <View
              className="rounded-2xl mb-5 overflow-hidden"
              style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border, shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
            >
              {packages.map((pkg, i) => (
                <TouchableOpacity
                  key={pkg.id}
                  className="flex-row items-center justify-between px-5 py-4"
                  style={{
                    borderBottomWidth: i < packages.length - 1 ? 1 : 0,
                    borderBottomColor: tokens.border,
                    backgroundColor: selectedPackage?.id === pkg.id ? tokens.card : undefined,
                  }}
                  onPress={() => {
                    setSelectedPackage(pkg);
                    setShowPackagePicker(false);
                  }}
                >
                  <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}>
                    {pkg.name}
                  </Text>
                  <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.primaryDark }]}>
                    ₦{pkg.price.toLocaleString()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* IUC Number */}
          <Text style={[typography.sectionTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Smart Card / IUC Number
          </Text>
          <View className="flex-row items-center rounded-2xl px-5 py-4 mb-2" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: iucNumber && !iucValid ? tokens.error : tokens.border }}>
            <TextInput
              className="flex-1"
              style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}
              placeholder="Enter IUC number"
              placeholderTextColor={tokens.textSecondary}
              keyboardType="number-pad"
              value={iucNumber}
              onChangeText={setIucNumber}
              maxLength={14}
            />
            <Ionicons name="card-outline" size={22} color={tokens.textSecondary} />
          </View>
          {iucNumber.length > 0 && !iucValid && (
            <Text style={[typography.caption, { marginBottom: 8, color: tokens.error }]}>
              IUC/smart card numbers are usually {MIN_IUC_LENGTH}+ digits.
            </Text>
          )}

          {/* Amount display */}
          {amount > 0 && (
            <View className="rounded-2xl px-5 py-4 mt-4 mb-2" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              <View className="flex-row items-center justify-between">
                <Text style={[typography.body, { fontSize: 18, color: tokens.textSecondary }]}>Amount</Text>
                <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>
                  ₦{amount.toLocaleString()}
                </Text>
              </View>
            </View>
          )}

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

      {selectedPackage && (
        <PaymentModal
          visible={showPayModal}
          onClose={() => setShowPayModal(false)}
          onPay={handlePay}
          submitting={submitting}
          amount={amount}
          balance={balance}
          details={[
            { label: "Provider", value: selectedProvider.name },
            { label: "Package", value: selectedPackage.name },
            { label: "IUC Number", value: iucNumber },
            { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
          ]}
        />
      )}
    </SafeAreaView>
  );
}

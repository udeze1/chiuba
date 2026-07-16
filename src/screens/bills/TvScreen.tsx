import { useState, useRef } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { PaymentModal } from "../../components/bills/PaymentModal";
import { TV_PROVIDERS, TV_PACKAGES, WALLET_BALANCE_BILLS } from "../../data/billsData";
import type { TvProvider, TvPackage } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { generateIdempotencyKey } from "../../lib/idempotency";

export function TvScreen({ navigation }: RootStackScreenProps<"Tv">) {
  const { tokens } = useTheme();
  const [selectedProvider, setSelectedProvider] = useState<TvProvider>(TV_PROVIDERS[0]);
  const [selectedPackage, setSelectedPackage] = useState<TvPackage | null>(null);
  const [iucNumber, setIucNumber] = useState("");
  const [showProviderPicker, setShowProviderPicker] = useState(false);
  const [showPackagePicker, setShowPackagePicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef(generateIdempotencyKey());

  const packages = TV_PACKAGES.filter((p) => p.providerId === selectedProvider.id);
  const amount = selectedPackage?.price || 0;
  const canPay = amount > 0 && iucNumber.length >= 10;

  function openPayment() {
    if (!canPay) return;
    idempotencyKey.current = generateIdempotencyKey();
    setShowPayModal(true);
  }

  async function handlePay() {
    setSubmitting(true);
    try {
      await apiRequest("/utilities/bill", {
        method: "POST",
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
        cashbackEarned: 0,
        newBalance: WALLET_BALANCE_BILLS - amount,
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't complete this payment. Check your connection and try again.";
      Alert.alert("Payment Failed", message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="px-5 pt-4 pb-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="flex-row items-center"
          >
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
            <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.primaryDark }]}>TV</Text>
          </TouchableOpacity>
          <TouchableOpacity>
            <Text style={[typography.button, { color: tokens.primary }]}>History</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1 px-5"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: 16, paddingBottom: 16 }}
        >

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
              <View className="h-12 w-12 rounded-xl items-center justify-center mr-3" style={{ backgroundColor: tokens.primaryLight }}>
                <Ionicons name="tv" size={24} color={tokens.primary} />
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
                  <View className="h-12 w-12 rounded-xl items-center justify-center mr-4" style={{ backgroundColor: tokens.primaryLight }}>
                    <Ionicons name="tv" size={24} color={tokens.primary} />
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
              style={[
                typography.body,
                { fontWeight: selectedPackage ? "600" : "400", color: selectedPackage ? tokens.textPrimary : tokens.textSecondary },
              ]}
            >
              {selectedPackage
                ? `${selectedPackage.name} — ₦${selectedPackage.price.toLocaleString()}`
                : "Choose a package"}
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
          <View className="flex-row items-center rounded-2xl px-5 py-4 mb-6" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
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

          {/* Amount display */}
          {amount > 0 && (
            <View className="rounded-2xl px-5 py-4 mb-2" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
              <View className="flex-row items-center justify-between">
                <Text style={[typography.body, { fontSize: 18, color: tokens.textSecondary }]}>Amount</Text>
                <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>
                  ₦{amount.toLocaleString()}
                </Text>
              </View>
            </View>
          )}

        </ScrollView>

        <View className="px-5 pb-6 pt-3" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
          <TouchableOpacity
            className="rounded-full py-4 items-center"
            style={{
              backgroundColor: canPay ? tokens.primary : tokens.disabled,
              ...(canPay
                ? { shadowColor: tokens.primary, shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }
                : {}),
            }}
            onPress={openPayment}
            activeOpacity={canPay ? 0.8 : 1}
          >
            <Text
              style={[typography.button, { color: canPay ? tokens.onPrimary : tokens.textSecondary }]}
            >
              {canPay
                ? `Pay ₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`
                : "Select package & enter IUC number"}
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
          cashback={0}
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

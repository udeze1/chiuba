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
import { CashbackBanner } from "../../components/bills/CashbackBanner";
import { PaymentModal } from "../../components/bills/PaymentModal";
import { NETWORKS, AIRTIME_AMOUNTS, CASHBACK_PERCENT, WALLET_BALANCE_BILLS } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { generateIdempotencyKey } from "../../lib/idempotency";

export function AirtimeScreen({ navigation }: RootStackScreenProps<"Airtime">) {
  const { tokens } = useTheme();
  const [selectedNetwork, setSelectedNetwork] = useState(NETWORKS[0]);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [showNetworkPicker, setShowNetworkPicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const idempotencyKey = useRef(generateIdempotencyKey());

  const amount = selectedAmount || Number(customAmount) || 0;
  const cashback = Math.round(amount * (CASHBACK_PERCENT / 100));
  const canPay = amount > 0 && !!phoneNumber;

  function openPayment() {
    if (!amount || !phoneNumber) return;
    idempotencyKey.current = generateIdempotencyKey(); // fresh key per distinct purchase attempt
    setShowPayModal(true);
  }

  async function handlePay() {
    setSubmitting(true);
    try {
      const result = await apiRequest<{ transactionId: string; reference: string }>("/utilities/airtime", {
        method: "POST",
        body: { phone: phoneNumber, amount, network: selectedNetwork.name.toUpperCase(), idempotencyKey: idempotencyKey.current },
      });
      setShowPayModal(false);
      navigation.navigate("PaymentSuccess", {
        serviceName: `${selectedNetwork.name} Airtime`,
        serviceType: "airtime",
        recipientLabel: "Mobile Number",
        recipientValue: phoneNumber,
        amount,
        cashbackEarned: cashback,
        newBalance: WALLET_BALANCE_BILLS - amount,
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't complete this purchase. Check your connection and try again.";
      Alert.alert("Purchase Failed", message);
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
            <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.primaryDark }]}>
              Airtime
            </Text>
          </TouchableOpacity>
          <TouchableOpacity>
            <Text style={[typography.button, { color: tokens.primary }]}>History</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 20 }}
        >
          <View className="px-5 pt-5">
            <CashbackBanner label="On all airtime purchases" />
          </View>

          {/* Network + Phone */}
          <View
            className="mx-5 rounded-2xl p-5"
            style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center gap-3">
              <TouchableOpacity
                className="flex-row items-center rounded-2xl px-4 py-3.5"
                style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
                onPress={() => setShowNetworkPicker(!showNetworkPicker)}
              >
                {/* Network's own brand color — not app theme, so its text
                    stays a literal white for guaranteed readability. */}
                <View
                  className="h-10 w-10 rounded-full items-center justify-center mr-2"
                  style={{ backgroundColor: selectedNetwork.color }}
                >
                  <Text style={[typography.cardTitle, { fontSize: 16, color: "#fff" }]}>
                    {selectedNetwork.name.charAt(0)}
                  </Text>
                </View>
                <Text style={[typography.cardTitle, { fontSize: 18, marginRight: 4, color: tokens.textPrimary }]}>
                  {selectedNetwork.name}
                </Text>
                <Ionicons name="chevron-down" size={18} color={tokens.textSecondary} />
              </TouchableOpacity>

              <View className="flex-1 flex-row items-center rounded-2xl px-4 py-3.5" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
                <TextInput
                  className="flex-1"
                  style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}
                  placeholder="Mobile Number"
                  placeholderTextColor={tokens.textSecondary}
                  keyboardType="phone-pad"
                  value={phoneNumber}
                  onChangeText={setPhoneNumber}
                  maxLength={11}
                />
                <Ionicons name="person-circle-outline" size={26} color={tokens.textSecondary} />
              </View>
            </View>

            {showNetworkPicker && (
              <View className="mt-4 pt-3" style={{ borderTopWidth: 1, borderTopColor: tokens.border }}>
                {NETWORKS.map((net) => (
                  <TouchableOpacity
                    key={net.id}
                    className="flex-row items-center px-4 py-3.5 rounded-xl"
                    style={{ backgroundColor: selectedNetwork.id === net.id ? tokens.card : undefined }}
                    onPress={() => {
                      setSelectedNetwork(net);
                      setShowNetworkPicker(false);
                    }}
                  >
                    <View
                      className="h-11 w-11 rounded-full mr-4 items-center justify-center"
                      style={{ backgroundColor: net.color }}
                    >
                      <Text style={[typography.cardTitle, { fontSize: 16, color: "#fff" }]}>
                        {net.name.charAt(0)}
                      </Text>
                    </View>
                    <Text style={[typography.cardTitle, { fontSize: 18, flex: 1, color: tokens.textPrimary }]}>
                      {net.name}
                    </Text>
                    {selectedNetwork.id === net.id && (
                      <Ionicons name="checkmark-circle" size={24} color={tokens.primary} />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          {/* Amount Grid */}
          <View
            className="mx-5 mt-4 rounded-2xl p-5"
            style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <Text style={[typography.sectionTitle, { marginBottom: 16, color: tokens.textPrimary }]}>
              Select Amount
            </Text>

            <View className="flex-row flex-wrap" style={{ gap: 10 }}>
              {AIRTIME_AMOUNTS.map((amt) => {
                const cb = Math.round(amt * (CASHBACK_PERCENT / 100));
                const isSelected = selectedAmount === amt;
                return (
                  <TouchableOpacity
                    key={amt}
                    className="rounded-2xl py-4 items-center"
                    style={{
                      width: "31%",
                      backgroundColor: isSelected ? tokens.primary : tokens.card,
                      borderWidth: isSelected ? 0 : 1,
                      borderColor: tokens.border,
                    }}
                    onPress={() => {
                      setSelectedAmount(amt);
                      setCustomAmount("");
                    }}
                    activeOpacity={0.7}
                  >
                    <Text
                      style={[
                        typography.smallLabel,
                        { fontSize: 12, marginBottom: 4, color: isSelected ? tokens.onPrimary : tokens.primary, opacity: isSelected ? 0.85 : 1 },
                      ]}
                    >
                      +₦{cb}
                    </Text>
                    <Text
                      style={[typography.screenTitle, { color: isSelected ? tokens.onPrimary : tokens.textPrimary }]}
                    >
                      ₦{amt.toLocaleString()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View className="flex-row items-center mt-5 gap-3">
              <View className="flex-1 flex-row items-center rounded-2xl px-4 py-3.5" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
                <Text style={[typography.screenTitle, { marginRight: 8, color: tokens.textSecondary }]}>₦</Text>
                <TextInput
                  className="flex-1"
                  style={[typography.screenTitle, { color: tokens.textPrimary }]}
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
                style={{
                  backgroundColor: canPay ? tokens.primary : tokens.disabled,
                  ...(canPay
                    ? { shadowColor: tokens.primary, shadowOpacity: 0.4, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 }
                    : {}),
                }}
                onPress={openPayment}
                activeOpacity={canPay ? 0.8 : 1}
              >
                <Text
                  style={[typography.button, { color: canPay ? tokens.onPrimary : tokens.textSecondary }]}
                >
                  Pay
                </Text>
              </TouchableOpacity>
            </View>

            <Text style={[typography.secondaryBody, { marginTop: 12, color: tokens.textSecondary }]}>
              Select an amount above or enter manually
            </Text>
          </View>

          {/* Wallet Balance */}
          <View
            className="mx-5 mt-4 rounded-2xl px-5 py-4 flex-row items-center justify-between"
            style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center">
              <Ionicons name="wallet" size={22} color={tokens.primary} />
              <Text style={[typography.body, { marginLeft: 12, color: tokens.textSecondary }]}>Wallet Balance</Text>
            </View>
            <Text style={[typography.cardTitle, { fontSize: 18, color: tokens.textPrimary }]}>
              ₦{WALLET_BALANCE_BILLS.toLocaleString("en-NG", { minimumFractionDigits: 2 })}
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <PaymentModal
        visible={showPayModal}
        onClose={() => setShowPayModal(false)}
        onPay={handlePay}
        submitting={submitting}
        amount={amount}
        cashback={cashback}
        details={[
          { label: "Product Name", value: `${selectedNetwork.name} Airtime` },
          { label: "Recipient Mobile", value: phoneNumber },
          { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
        ]}
      />
    </SafeAreaView>
  );
}

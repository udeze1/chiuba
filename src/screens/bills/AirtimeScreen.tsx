import { useState, useRef, useEffect } from "react";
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
import { CashbackBanner } from "../../components/bills/CashbackBanner";
import { InlineBanner } from "../../components/bills/InlineBanner";
import { PaymentModal } from "../../components/bills/PaymentModal";
import { RecipientRow } from "../../components/transfer/RecipientRow";
import { NETWORKS, AIRTIME_AMOUNTS, CASHBACK_PERCENT, CASHBACK_BALANCE } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing, radius } from "../../theme/spacing";
import { apiRequest } from "../../lib/apiClient";
import { describePaymentError, resolvePostPaymentBalance } from "../../lib/billErrors";
import { generateIdempotencyKey } from "../../lib/idempotency";
import { useWalletBalance } from "../../hooks/useWalletBalance";
import { useProfile } from "../../hooks/useProfile";
import { usePrivacy } from "../../theme/PrivacyProvider";

type AirtimePaymentResult = {
  reference: string;
  newBalance?: number;
};

type RecentNumber = { phone: string; network: string | null };

export function AirtimeScreen({ navigation }: RootStackScreenProps<"Airtime">) {
  const { tokens } = useTheme();
  const { balance, refetch: refetchBalance } = useWalletBalance();
  const { profile } = useProfile();
  const { hideStats, setHideStats } = usePrivacy();
  const [selectedNetwork, setSelectedNetwork] = useState(NETWORKS[0]);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [showNetworkPicker, setShowNetworkPicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [errorTone, setErrorTone] = useState<"warning" | "error">("warning");
  const [recentNumbers, setRecentNumbers] = useState<RecentNumber[]>([]);
  const [recentExpanded, setRecentExpanded] = useState(false);
  const idempotencyKey = useRef(generateIdempotencyKey());

  // Registered number as the default recipient — set once, on first load
  // only, so it never clobbers a number the user has since typed or picked
  // from Recent.
  useEffect(() => {
    if (profile?.phone && !phoneNumber) {
      setPhoneNumber(profile.phone);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile?.phone]);

  useEffect(() => {
    apiRequest<{ success: boolean; numbers: RecentNumber[] }>("/utilities/recent-numbers")
      .then(res => setRecentNumbers(res.numbers))
      .catch(() => {
        // Best-effort — Recent is a convenience list, not required for the
        // purchase flow to work.
      });
  }, []);

  function selectRecentNumber(entry: RecentNumber) {
    setPhoneNumber(entry.phone);
    const net = NETWORKS.find(n => n.name.toUpperCase() === entry.network);
    if (net) setSelectedNetwork(net);
  }

  const amount = selectedAmount || Number(customAmount) || 0;
  const cashback = Math.round(amount * (CASHBACK_PERCENT / 100));
  const canPay = amount > 0 && !!phoneNumber;

  function openPayment() {
    if (!amount || !phoneNumber) return;
    setErrorMessage(null);
    idempotencyKey.current = generateIdempotencyKey(); // fresh key per distinct purchase attempt
    setShowPayModal(true);
  }

  async function handlePay() {
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const result = await apiRequest<AirtimePaymentResult>("/utilities/airtime", {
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
        newBalance: await resolvePostPaymentBalance(result.newBalance, refetchBalance, balance),
        reference: result.reference,
      });
    } catch (err) {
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
          <TouchableOpacity
            onPress={() => navigation.navigate("MainTabs", { screen: "Activity", params: { initialFilter: "airtime_data" } })}
          >
            <Text style={[typography.button, { color: tokens.primary }]}>History</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 20 }}
        >
          <View className="px-5 pt-5">
            {errorMessage && <InlineBanner tone={errorTone} message={errorMessage} />}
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

          {/* Recent — past airtime/data recipient numbers, most recent
              first (real purchase history only, same technique as the
              Transfer screens' Recent section). The registered number stays
              the default fill above; tapping a recent number here just
              switches the field to that number instead. */}
          {recentNumbers.length > 0 && (
            <View className="mx-5 mt-4">
              <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: spacing.sm }]}>Recent</Text>
              <View style={{ backgroundColor: tokens.surface, borderRadius: radius.md, overflow: "hidden", borderWidth: 1, borderColor: `${tokens.textSecondary}33` }}>
                <RecipientRow
                  variant="recent"
                  avatarSize={44}
                  initials=""
                  name={recentNumbers[0].phone}
                  subtitle={recentNumbers[0].network ?? "Recently used"}
                  isLast={!recentExpanded || recentNumbers.length === 1}
                  onPress={() => selectRecentNumber(recentNumbers[0])}
                  expanded={recentExpanded}
                  onToggleExpand={recentNumbers.length > 1 ? () => setRecentExpanded(!recentExpanded) : undefined}
                />
                {recentExpanded &&
                  recentNumbers.slice(1).map((n, i, arr) => (
                    <RecipientRow
                      key={n.phone}
                      variant="recent"
                      avatarSize={44}
                      initials=""
                      name={n.phone}
                      subtitle={n.network ?? "Recently used"}
                      isLast={i === arr.length - 1}
                      onPress={() => selectRecentNumber(n)}
                    />
                  ))}
              </View>
            </View>
          )}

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
                      // A quick-amount tap is a complete, deliberate choice
                      // (unlike typing a custom amount digit-by-digit) — jump
                      // straight to confirmation, matching Data's bundle-tap
                      // behavior, as long as a phone number is already in.
                      if (phoneNumber) {
                        setErrorMessage(null);
                        idempotencyKey.current = generateIdempotencyKey();
                        setShowPayModal(true);
                      }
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

          {/* Wallet Balance — same row every other Bills screen (Bills, TV,
              Electricity, Betting) uses, with a hide/show toggle added using
              the same shared privacy state and "•••• " masking as
              PersonalProfileScreen's "Hide stats" control. */}
          <View
            className="mx-5 mt-4 rounded-2xl px-5 py-4 flex-row items-center justify-between"
            style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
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
        cashback={cashback}
        cashbackBalance={CASHBACK_BALANCE}
        balance={balance}
        details={[
          { label: "Product Name", value: `${selectedNetwork.name} Airtime` },
          { label: "Recipient Mobile", value: phoneNumber },
          { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
        ]}
      />
    </SafeAreaView>
  );
}

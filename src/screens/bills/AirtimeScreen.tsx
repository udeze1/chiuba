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
import { RecipientCard } from "../../components/bills/RecipientCard";
import { WalletBalanceRow } from "../../components/bills/WalletBalanceRow";
import { InlineBanner } from "../../components/bills/InlineBanner";
import { PaymentModal } from "../../components/bills/PaymentModal";
import { RecipientRow } from "../../components/transfer/RecipientRow";
import { NETWORKS, AIRTIME_AMOUNTS } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing, radius } from "../../theme/spacing";
import { apiRequest, ApiError } from "../../lib/apiClient";
import { isAuthorisationCancelled } from "../../lib/transactionAuth";
import { normalizeNigerianMobile } from "../../lib/phoneNumber";
import { describePurchaseOutcome, type PurchaseResponse } from "../../lib/purchaseOutcome";
import { describePaymentError, resolvePostPaymentBalance } from "../../lib/billErrors";
import { generateIdempotencyKey } from "../../lib/idempotency";
import { useWalletBalance } from "../../hooks/useWalletBalance";
import { useProfile } from "../../hooks/useProfile";

type AirtimePaymentResult = PurchaseResponse & {
  reference: string;
  newBalance?: number;
};

// Matches the server (POST /utilities/airtime): ₦50 – ₦50,000.
const MIN_AIRTIME = 50;
const MAX_AIRTIME = 50_000;

type RecentNumber = { phone: string; network: string | null };

export function AirtimeScreen({ navigation }: RootStackScreenProps<"Airtime">) {
  const { tokens } = useTheme();
  const { balance, refetch: refetchBalance } = useWalletBalance();
  const { profile } = useProfile();
  const [selectedNetwork, setSelectedNetwork] = useState(NETWORKS[0]);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [phoneInvalid, setPhoneInvalid] = useState(false);
  const [modalError, setModalError] = useState<{ tone: "warning" | "error"; message: string } | null>(null);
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
    setPhoneInvalid(false);
    const net = NETWORKS.find(n => n.name.toUpperCase() === entry.network);
    if (net) setSelectedNetwork(net);
  }

  const amount = selectedAmount || Number(customAmount) || 0;
  const canPay = amount > 0 && !!phoneNumber;

  // The one place a purchase attempt starts (Pay button and quick-amount taps):
  // checks the number and amount BEFORE the payment sheet opens.
  function startPayment(forAmount: number) {
    setErrorMessage(null);
    setModalError(null);
    const normalized = normalizeNigerianMobile(phoneNumber);
    if (!normalized) {
      setPhoneInvalid(true);
      return;
    }
    setPhoneInvalid(false);
    if (normalized !== phoneNumber) setPhoneNumber(normalized);
    if (forAmount < MIN_AIRTIME || forAmount > MAX_AIRTIME) {
      setErrorTone("warning");
      setErrorMessage(`Airtime must be between ₦${MIN_AIRTIME} and ₦${MAX_AIRTIME.toLocaleString()}.`);
      return;
    }
    idempotencyKey.current = generateIdempotencyKey(); // fresh key per distinct purchase attempt
    setShowPayModal(true);
  }

  function openPayment() {
    if (!amount) return;
    startPayment(amount);
  }

  async function handlePay() {
    setSubmitting(true);
    setErrorMessage(null);
    setModalError(null);
    try {
      const result = await apiRequest<AirtimePaymentResult>("/utilities/airtime", {
        method: "POST",
        authorise: { purpose: "airtime", title: "You are buying airtime", amountLabel: "₦" + Number(amount).toLocaleString("en-NG"), subtitle: `${selectedNetwork.name} for ${phoneNumber}` },
        body: { phone: phoneNumber, amount, network: selectedNetwork.name.toUpperCase(), idempotencyKey: idempotencyKey.current },
      });
      // A 2xx is not always a success: a held or replayed purchase must never
      // reach the success screen.
      const outcome = describePurchaseOutcome(result);
      if (outcome.kind === "pending") {
        setShowPayModal(false);
        setErrorTone("warning");
        setErrorMessage(outcome.message);
        refetchBalance();
        return;
      }
      if (outcome.kind === "failed") {
        idempotencyKey.current = generateIdempotencyKey();
        setModalError({ tone: "warning", message: outcome.message });
        refetchBalance();
        return;
      }
      setShowPayModal(false);
      navigation.navigate("PaymentSuccess", {
        serviceName: `${selectedNetwork.name} Airtime`,
        serviceType: "airtime",
        recipientLabel: "Mobile Number",
        recipientValue: phoneNumber,
        amount,
        newBalance: await resolvePostPaymentBalance(result.newBalance, refetchBalance, balance),
        reference: result.reference,
      });
    } catch (err) {
      if (isAuthorisationCancelled(err)) return;                  // the customer backed out of the approval: nothing was sent, nothing to report
      const { tone, message } = describePaymentError(err);
      // The server answered, so this attempt is settled (refused, or reversed):
      // the next try is a new purchase and needs a new key. With no answer at
      // all (network drop) the outcome is unknown, so the SAME key is kept — a
      // retry then cannot charge twice.
      if (err instanceof ApiError) idempotencyKey.current = generateIdempotencyKey();
      setModalError({ tone, message });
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
            <TouchableOpacity onPress={() => navigation.navigate("ScheduleAirtime")} accessibilityRole="button" accessibilityLabel="Schedule airtime for later" style={{ alignSelf: "flex-end" }}>
              <Text style={[typography.button, { color: tokens.primary }]}>Schedule for later</Text>
            </TouchableOpacity>
          </View>

          <RecipientCard
            network={selectedNetwork}
            onNetworkChange={setSelectedNetwork}
            phone={phoneNumber}
            onPhoneChange={(p) => { setPhoneNumber(p); setPhoneInvalid(false); }}
            invalid={phoneInvalid}
          />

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
                      // A quick-amount tap is a complete, deliberate choice —
                      // jump straight to confirmation (same as Data's bundle tap).
                      startPayment(amt);
                    }}
                    activeOpacity={0.7}
                  >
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

          <WalletBalanceRow balance={balance} />
        </ScrollView>
      </KeyboardAvoidingView>

      <PaymentModal
        visible={showPayModal}
        onClose={() => { setShowPayModal(false); setModalError(null); }}
        onPay={handlePay}
        submitting={submitting}
        amount={amount}
        error={modalError}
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

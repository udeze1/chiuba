import { useState, useRef, useEffect } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { RecipientCard } from "../../components/bills/RecipientCard";
import { WalletBalanceRow } from "../../components/bills/WalletBalanceRow";
import { InlineBanner } from "../../components/bills/InlineBanner";
import { PaymentModal } from "../../components/bills/PaymentModal";
import { RecipientRow } from "../../components/transfer/RecipientRow";
import { NETWORKS, DATA_BUNDLES } from "../../data/billsData";
import type { DataBundle } from "../../data/billsData";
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

type DataPaymentResult = PurchaseResponse & {
  reference: string;
  newBalance?: number;
};

type RecentNumber = { phone: string; network: string | null };

export function DataScreen({ navigation }: RootStackScreenProps<"Data">) {
  const { tokens } = useTheme();
  const { balance, refetch: refetchBalance } = useWalletBalance();
  const { profile } = useProfile();
  const [selectedNetwork, setSelectedNetwork] = useState(NETWORKS[0]);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [phoneInvalid, setPhoneInvalid] = useState(false);
  const [modalError, setModalError] = useState<{ tone: "warning" | "error"; message: string } | null>(null);
  const [selectedBundle, setSelectedBundle] = useState<DataBundle | null>(null);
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

  function selectBundle(bundle: DataBundle) {
    setSelectedBundle(bundle);
    setErrorMessage(null);
    setModalError(null);
    const normalized = normalizeNigerianMobile(phoneNumber);
    if (!normalized) {
      setPhoneInvalid(true);
      return;
    }
    setPhoneInvalid(false);
    if (normalized !== phoneNumber) setPhoneNumber(normalized);
    idempotencyKey.current = generateIdempotencyKey();
    setShowPayModal(true);
  }

  async function handlePay() {
    if (!selectedBundle) return;
    setSubmitting(true);
    setErrorMessage(null);
    setModalError(null);
    try {
      const result = await apiRequest<DataPaymentResult>("/utilities/data", {
        method: "POST",
        authorise: { purpose: "data", title: "You are buying data", amountLabel: "₦" + Number(selectedBundle.price).toLocaleString("en-NG"), subtitle: `${selectedNetwork.name} ${selectedBundle.size} for ${phoneNumber}` },
        body: {
          phone: phoneNumber,
          planCode: selectedBundle.id,
          planName: `${selectedBundle.size} (${selectedBundle.validity})`,
          amount: selectedBundle.price,
          network: selectedNetwork.name.toUpperCase(),
          idempotencyKey: idempotencyKey.current,
        },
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
        serviceName: `${selectedNetwork.name} Data (${selectedBundle.size})`,
        serviceType: "data",
        recipientLabel: "Mobile Number",
        recipientValue: phoneNumber,
        amount: selectedBundle.price,
        newBalance: await resolvePostPaymentBalance(result.newBalance, refetchBalance, balance),
        reference: result.reference,
      });
    } catch (err) {
      if (isAuthorisationCancelled(err)) return;                  // the customer backed out of the approval: nothing was sent, nothing to report
      const { tone, message } = describePaymentError(err);
      // Server answered => this attempt is settled, next try needs a new key.
      // No answer (network drop) => outcome unknown, keep the SAME key so a
      // retry cannot charge twice.
      if (err instanceof ApiError) idempotencyKey.current = generateIdempotencyKey();
      setModalError({ tone, message });
      refetchBalance();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4 flex-row items-center justify-between" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.primaryDark }]}>Data</Text>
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

        {/* Bundle Grid */}
        <View
          className="mx-5 mt-4 rounded-2xl p-5"
          style={{ backgroundColor: tokens.surface, shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
        >
          <Text style={[typography.sectionTitle, { marginBottom: 16, color: tokens.textPrimary }]}>
            Select Bundle
          </Text>

          <View className="flex-row flex-wrap" style={{ gap: 10 }}>
            {DATA_BUNDLES.map((bundle) => {
              const isSelected = selectedBundle?.id === bundle.id;
              return (
                <TouchableOpacity
                  key={bundle.id}
                  className="rounded-2xl py-4 px-2 items-center"
                  style={{
                    width: "31%",
                    backgroundColor: isSelected ? tokens.primary : tokens.card,
                    borderWidth: isSelected ? 0 : 1,
                    borderColor: tokens.border,
                  }}
                  onPress={() => selectBundle(bundle)}
                  activeOpacity={0.7}
                >
                  <Text
                    style={[typography.screenTitle, { color: isSelected ? tokens.onPrimary : tokens.textPrimary }]}
                  >
                    {bundle.size}
                  </Text>
                  <Text
                    style={[typography.caption, { marginTop: 4, color: isSelected ? tokens.onPrimary : tokens.textSecondary, opacity: isSelected ? 0.85 : 1 }]}
                  >
                    {bundle.validity}
                  </Text>
                  <Text
                    style={[typography.cardTitle, { marginTop: 4, color: isSelected ? tokens.onPrimary : tokens.primaryDark }]}
                  >
                    ₦{bundle.price.toLocaleString()}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text style={[typography.secondaryBody, { marginTop: 16, color: tokens.textSecondary }]}>
            Tap a bundle to continue to payment
          </Text>
        </View>

        <WalletBalanceRow balance={balance} />
      </ScrollView>

      {selectedBundle && (
        <PaymentModal
          visible={showPayModal}
          onClose={() => { setShowPayModal(false); setModalError(null); }}
          onPay={handlePay}
          submitting={submitting}
          amount={selectedBundle.price}
          error={modalError}
          balance={balance}
          details={[
            { label: "Product Name", value: `${selectedNetwork.name} Data (${selectedBundle.size})` },
            { label: "Recipient Mobile", value: phoneNumber },
            { label: "Amount", value: `₦${selectedBundle.price.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
          ]}
        />
      )}
    </SafeAreaView>
  );
}

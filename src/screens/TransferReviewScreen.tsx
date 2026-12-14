import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useState, useRef } from "react";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";
import { apiRequest, ApiError } from "../lib/apiClient";
import { generateIdempotencyKey } from "../lib/idempotency";
import { describeTransferOutcome, type TransferResponse } from "../lib/transferOutcome";
import { authoriseTransaction, isAuthorisationCancelled } from "../lib/transactionAuth";

const cardShadow = {
  shadowColor: "#000",
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 3 },
  elevation: 3,
};

export function TransferReviewScreen({
  navigation,
  route,
}: RootStackScreenProps<"TransferReview">) {
  const { tokens } = useTheme();
  const { type, bankName, bankCode, accountNumber, accountName, amount, narration } = route.params;
  const [processing, setProcessing] = useState(false);
  // One key for the lifetime of this screen — reused across retries so a
  // double-tap or a retry after a network error replays instead of double-moving money.
  const idempotencyKey = useRef(generateIdempotencyKey()).current;

  const formattedAmount =
    "₦" + parseFloat(amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fee = type === "chiuba" ? "Free" : "₦10.00";

  async function handleConfirm() {
    if (processing) return;
    // The payment is exactly this request body. The customer approves it first (Transaction PIN, or Face ID / fingerprint once set up); the server binds the approval to these exact details and
    // refuses the payment if the amount, recipient or key differ. Nothing is sent until the approval is complete, so creating the Transaction PIN here can never send the payment twice.
    const body = type === "chiuba"
      ? { recipientAccountNumber: accountNumber, amount: parseFloat(amount), description: narration, idempotencyKey }
      : { bankCode, bankAccountNumber: accountNumber, amount: parseFloat(amount), description: narration, idempotencyKey };
    let headers: Record<string, string>;
    try {
      ({ headers } = await authoriseTransaction({ purpose: type === "chiuba" ? "transfer" : "withdraw", body, title: "You are sending", amountLabel: formattedAmount, subtitle: accountName }));
    } catch (err) {
      if (!isAuthorisationCancelled(err)) Alert.alert("Transfer Not Started", err instanceof Error ? err.message : "We couldn't confirm the payment. Please try again.");
      return;
    }
    setProcessing(true);
    try {
      const result = await apiRequest<TransferResponse>(type === "chiuba" ? "/wallet/transfer" : "/wallet/withdraw", { method: "POST", body, headers });

      // Only a real success reaches the success screen. A transfer that is still processing, held for review,
      // failed or reversed (including a replay of an earlier attempt) must say so, and a processing transfer must
      // tell the customer not to try again.
      const outcome = describeTransferOutcome(result);
      if (outcome.kind === "pending") {
        Alert.alert(outcome.title, outcome.message, [{ text: "OK", onPress: () => navigation.popToTop() }]);
        return;
      }
      if (outcome.kind === "failed") {
        Alert.alert("Transfer Not Completed", outcome.message);
        return;
      }
      navigation.replace("TransferSuccess", {
        type,
        accountName,
        amount,
        reference: result.reference ?? "",
      });
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't complete the transfer. Check your connection and try again.";
      Alert.alert("Transfer Failed", message);
    } finally {
      setProcessing(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }} edges={["top"]}>
      {/* Header */}
      <View className="px-5 pt-4 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <View className="flex-row items-center justify-between">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="h-11 w-11 items-center justify-center"
            hitSlop={8}
          >
            <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          </TouchableOpacity>
          <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>Review Transfer</Text>
          <View className="w-11" />
        </View>
      </View>

      <View className="flex-1 px-5 pt-6">
        {/* Amount Display Card */}
        <View
          className="rounded-2xl p-5 items-center mb-6"
          style={{ ...cardShadow, backgroundColor: tokens.surface }}
        >
          <View className="h-20 w-20 rounded-full items-center justify-center mb-4" style={{ backgroundColor: tokens.card }}>
            <Ionicons
              name={type === "chiuba" ? "send" : "business"}
              size={34}
              color={tokens.primary}
            />
          </View>
          <Text style={[typography.body, { marginBottom: 8, color: tokens.textSecondary }]}>You are sending</Text>
          <Text style={[typography.display, { fontSize: 30, lineHeight: 36, color: tokens.textPrimary }]}>{formattedAmount}</Text>
        </View>

        {/* Detail Summary Card */}
        <View className="rounded-2xl p-5" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
          <DetailRow label="To" value={accountName} tokens={tokens} />
          <DetailRow
            label={type === "chiuba" ? "Chiuba ID" : "Account Number"}
            value={accountNumber}
            tokens={tokens}
          />
          {bankName && <DetailRow label="Bank" value={bankName} tokens={tokens} />}
          {narration && <DetailRow label="Narration" value={narration} tokens={tokens} />}
          <DetailRow label="Fee" value={fee} tokens={tokens} />
          <View style={{ borderBottomWidth: 1, borderBottomColor: tokens.border, marginVertical: 4 }} />
          <DetailRow
            label="Total"
            value={
              type === "chiuba"
                ? formattedAmount
                : `₦${(parseFloat(amount) + 10).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`
            }
            bold
            tokens={tokens}
          />
        </View>

        <View className="flex-1" />
      </View>

      {/* Bottom Button */}
      <View className="px-5 pb-8 pt-4" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
        <TouchableOpacity
          className="rounded-full py-5 flex-row items-center justify-center"
          onPress={handleConfirm}
          disabled={processing}
          activeOpacity={0.8}
          style={{ backgroundColor: tokens.primary, shadowColor: tokens.primary, shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}
        >
          {processing ? (
            <ActivityIndicator color={tokens.onPrimary} />
          ) : (
            <>
              <Text style={[typography.button, { marginRight: 8, color: tokens.onPrimary }]}>Confirm Transfer</Text>
              <Ionicons name="lock-closed" size={18} color={tokens.onPrimary} />
            </>
          )}
        </TouchableOpacity>
      </View>

      {/* PIN Entry Modal */}
    </SafeAreaView>
  );
}

function DetailRow({
  label,
  value,
  bold,
  tokens,
}: {
  label: string;
  value: string;
  bold?: boolean;
  tokens: ThemeTokens;
}) {
  return (
    <View className="flex-row items-center justify-between py-4" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <Text style={[typography.body, { color: tokens.textSecondary }]}>{label}</Text>
      <Text
        style={[typography.cardTitle, { color: tokens.textPrimary }]}
      >
        {value}
      </Text>
    </View>
  );
}

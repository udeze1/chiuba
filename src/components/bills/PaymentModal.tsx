import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  Switch,
  ScrollView,
  ActivityIndicator,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

export interface PaymentDetail {
  label: string;
  value: string;
}

interface PaymentModalProps {
  visible: boolean;
  onClose: () => void;
  onPay: () => void;
  amount: number;
  details: PaymentDetail[];
  cashback: number;
  cashbackBalance?: number;
  // Real wallet balance (GET /wallet/balance) — replaces the hardcoded
  // WALLET_BALANCE_BILLS mock every caller used to show here regardless of
  // the user's actual balance. `null` while still loading.
  balance: number | null;
  submitting?: boolean;
}

export function PaymentModal({
  visible,
  onClose,
  onPay,
  amount,
  details,
  cashback,
  cashbackBalance = 0,
  balance,
  submitting = false,
}: PaymentModalProps) {
  const { tokens } = useTheme();
  const [useCashback, setUseCashback] = useState(true);
  const hasCashback = cashback > 0;
  const insufficientBalance = balance != null && amount > balance;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View className="flex-1" style={{ backgroundColor: tokens.background }}>
        <View className="flex-row items-center justify-between px-6 pt-14 pb-2">
          <Text style={[typography.sectionTitle, { color: tokens.textSecondary }]}>Pay</Text>
          <TouchableOpacity
            onPress={onClose}
            className="h-10 w-10 rounded-full items-center justify-center"
            style={{ backgroundColor: tokens.surface }}
          >
            <Ionicons name="close" size={24} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1 px-6"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 24 }}
        >
          <View className="items-center mt-4 mb-8">
            <Text style={[typography.display, { fontSize: 40, lineHeight: 46, color: tokens.textPrimary }]}>
              ₦{amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}
            </Text>
          </View>

          <View className="rounded-2xl p-5 mb-6" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
            {details.map((detail, i) => (
              <View
                key={i}
                className="flex-row items-center justify-between py-3.5"
                style={i < details.length - 1 ? { borderBottomWidth: 1, borderBottomColor: tokens.border } : undefined}
              >
                <Text style={[typography.body, { color: tokens.textSecondary }]}>{detail.label}</Text>
                <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
                  {detail.value}
                </Text>
              </View>
            ))}
          </View>

          {hasCashback && (
            <>
              <View className="flex-row items-center justify-between mb-2">
                <View>
                  <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
                    Use Cashback
                  </Text>
                  <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>
                    ₦{cashbackBalance.toFixed(2)} available
                  </Text>
                </View>
                <Switch
                  value={useCashback}
                  onValueChange={setUseCashback}
                  trackColor={{ false: tokens.disabled, true: tokens.primary }}
                  thumbColor="#fff"
                />
              </View>
              <Text style={[typography.cardTitle, { color: tokens.primary, marginBottom: 24 }]}>
                +₦{cashback} Cashback
              </Text>
            </>
          )}

          <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginBottom: 12 }]}>
            Payment Method
          </Text>
          <View
            className="flex-row items-center rounded-2xl p-5"
            style={{
              backgroundColor: tokens.card,
              borderWidth: 2,
              borderColor: insufficientBalance ? tokens.error : tokens.border,
            }}
          >
            <Ionicons name="wallet" size={24} color={insufficientBalance ? tokens.error : tokens.primary} />
            <View className="flex-1 ml-4">
              <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>
                Available Balance
              </Text>
              <Text style={[typography.secondaryBody, { color: tokens.textSecondary, marginTop: 2 }]}>
                {balance == null ? "Loading…" : `₦${balance.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
              </Text>
            </View>
            {balance == null ? (
              <ActivityIndicator color={tokens.textSecondary} />
            ) : insufficientBalance ? (
              <Ionicons name="alert-circle" size={28} color={tokens.error} />
            ) : (
              <Ionicons name="checkmark-circle" size={28} color={tokens.primary} />
            )}
          </View>

          {insufficientBalance && (
            <Text style={[typography.secondaryBody, { color: tokens.error, marginTop: 10 }]}>
              This amount is more than your available balance. Top up your wallet to continue.
            </Text>
          )}
        </ScrollView>

        <View className="px-6 pb-10 pt-4" style={{ backgroundColor: tokens.surface, borderTopWidth: 1, borderTopColor: tokens.border }}>
          <TouchableOpacity
            className="rounded-full py-5 items-center"
            onPress={onPay}
            disabled={submitting || insufficientBalance}
            activeOpacity={0.8}
            style={{
              backgroundColor: insufficientBalance ? tokens.disabled : tokens.primary,
              opacity: submitting ? 0.7 : 1,
              ...(insufficientBalance ? {} : { shadowColor: tokens.primary, shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }),
            }}
          >
            {submitting ? (
              <ActivityIndicator color={tokens.onPrimary} />
            ) : (
              <Text style={[typography.sectionTitle, { color: insufficientBalance ? tokens.textSecondary : tokens.onPrimary }]}>
                {insufficientBalance
                  ? "Insufficient Balance"
                  : `Pay ₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
              </Text>
            )}
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

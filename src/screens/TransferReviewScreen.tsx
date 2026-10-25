import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Alert,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useState, useRef } from "react";
import * as LocalAuthentication from "expo-local-authentication";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import type { ThemeTokens } from "../theme/tokens";
import { typography } from "../theme/typography";
import { apiRequest, ApiError } from "../lib/apiClient";
import { generateIdempotencyKey } from "../lib/idempotency";
import { describeTransferOutcome, type TransferResponse } from "../lib/transferOutcome";

const cardShadow = {
  shadowColor: "#000",
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 3 },
  elevation: 3,
};

const PIN_LENGTH = 4;
const CORRECT_PIN = "1234";
const PIN_PAD: (string | null)[] = [
  "1", "2", "3",
  "4", "5", "6",
  "7", "8", "9",
  null, "0", "del",
];

export function TransferReviewScreen({
  navigation,
  route,
}: RootStackScreenProps<"TransferReview">) {
  const { tokens } = useTheme();
  const { type, bankName, bankCode, accountNumber, accountName, amount, narration } = route.params;
  const [processing, setProcessing] = useState(false);
  const [pinModalVisible, setPinModalVisible] = useState(false);
  const [modalPin, setModalPin] = useState<string[]>([]);
  const [pinError, setPinError] = useState("");
  // One key for the lifetime of this screen — reused across retries so a
  // double-tap or a retry after a network error replays instead of double-moving money.
  const idempotencyKey = useRef(generateIdempotencyKey()).current;

  const formattedAmount =
    "₦" + parseFloat(amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fee = type === "chiuba" ? "Free" : "₦10.00";

  async function handleConfirm() {
    setProcessing(true);
    try {
      const result = type === "chiuba"
        ? await apiRequest<TransferResponse>("/wallet/transfer", {
            method: "POST",
            body: {
              recipientAccountNumber: accountNumber,
              amount: parseFloat(amount),
              description: narration,
              idempotencyKey,
            },
          })
        : await apiRequest<TransferResponse>("/wallet/withdraw", {
            method: "POST",
            body: {
              bankCode,
              bankAccountNumber: accountNumber,
              amount: parseFloat(amount),
              description: narration,
              idempotencyKey,
            },
          });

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

  async function handleAuth() {
    try {
      const compatible = await LocalAuthentication.hasHardwareAsync();
      const enrolled = await LocalAuthentication.isEnrolledAsync();
      if (compatible && enrolled) {
        const result = await LocalAuthentication.authenticateAsync({
          promptMessage: `Confirm ${formattedAmount} transfer`,
          fallbackLabel: "Use PIN",
          cancelLabel: "Cancel",
          disableDeviceFallback: false,
        });
        if (result.success) {
          handleConfirm();
          return;
        }
      }
    } catch {}
    // Biometric unavailable / failed / cancelled — fall back to PIN
    setModalPin([]);
    setPinError("");
    setPinModalVisible(true);
  }

  function handleModalKey(key: string) {
    setPinError("");
    if (key === "del") {
      setModalPin((p) => p.slice(0, -1));
      return;
    }
    if (modalPin.length >= PIN_LENGTH) return;
    const next = [...modalPin, key];
    setModalPin(next);
    if (next.length === PIN_LENGTH) {
      setTimeout(() => {
        if (next.join("") === CORRECT_PIN) {
          setPinModalVisible(false);
          setModalPin([]);
          handleConfirm();
        } else {
          setPinError("Wrong PIN. Try again.");
          setTimeout(() => setModalPin([]), 600);
        }
      }, 100);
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
          onPress={handleAuth}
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
      <Modal
        visible={pinModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setPinModalVisible(false)}
      >
        <View
          style={{
            flex: 1,
            backgroundColor: "rgba(0,0,0,0.5)",
            justifyContent: "flex-end",
          }}
        >
          <View
            style={{
              backgroundColor: tokens.surface,
              borderTopLeftRadius: 28,
              borderTopRightRadius: 28,
              paddingHorizontal: 28,
              paddingTop: 20,
              paddingBottom: 44,
            }}
          >
            {/* Handle */}
            <View
              style={{
                width: 40,
                height: 4,
                backgroundColor: tokens.border,
                borderRadius: 2,
                alignSelf: "center",
                marginBottom: 24,
              }}
            />

            {/* Modal Header */}
            <View
              style={{
                flexDirection: "row",
                justifyContent: "space-between",
                alignItems: "center",
                marginBottom: 8,
              }}
            >
              <View>
                <Text style={[typography.screenTitle, { fontSize: 19, color: tokens.primaryDark }]}>
                  Confirm with PIN
                </Text>
                <Text style={[typography.secondaryBody, { marginTop: 3, color: tokens.textSecondary }]}>
                  Enter your 4-digit transaction PIN
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setPinModalVisible(false)}
                style={{
                  height: 36,
                  width: 36,
                  borderRadius: 18,
                  backgroundColor: tokens.background,
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name="close" size={20} color={tokens.textSecondary} />
              </TouchableOpacity>
            </View>

            {/* Amount reminder */}
            <View
              style={{
                backgroundColor: tokens.card,
                borderRadius: 14,
                paddingVertical: 12,
                paddingHorizontal: 16,
                marginTop: 16,
                marginBottom: 24,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <Ionicons name="shield-checkmark-outline" size={18} color={tokens.primary} />
              <Text
                style={[typography.secondaryBody, { fontSize: 14, fontWeight: "600", color: tokens.primaryDark, marginLeft: 10 }]}
              >
                Sending {formattedAmount} to {accountName}
              </Text>
            </View>

            {/* PIN dots */}
            <View style={{ alignItems: "center", marginBottom: 28 }}>
              <View style={{ flexDirection: "row", gap: 14 }}>
                {Array.from({ length: PIN_LENGTH }).map((_, i) => (
                  <View
                    key={i}
                    style={{
                      width: 14,
                      height: 14,
                      borderRadius: 7,
                      backgroundColor: i < modalPin.length ? tokens.primary : tokens.disabled,
                      transform: [{ scale: i < modalPin.length ? 1.2 : 1 }],
                    }}
                  />
                ))}
              </View>
              {pinError ? (
                <Text
                  style={[typography.secondaryBody, { color: tokens.error, fontWeight: "600", marginTop: 10 }]}
                >
                  {pinError}
                </Text>
              ) : null}
            </View>

            {/* Numpad */}
            <View>
              {[0, 1, 2, 3].map((row) => (
                <View
                  key={row}
                  style={{
                    flexDirection: "row",
                    justifyContent: "space-between",
                    marginBottom: 10,
                  }}
                >
                  {PIN_PAD.slice(row * 3, row * 3 + 3).map((key, col) => {
                    if (key === null) {
                      return <View key={`empty-${col}`} style={{ width: 72 }} />;
                    }
                    if (key === "del") {
                      return (
                        <TouchableOpacity
                          key="del"
                          activeOpacity={0.6}
                          onPress={() => handleModalKey("del")}
                          onLongPress={() => setModalPin([])}
                          style={{
                            width: 72,
                            height: 72,
                            borderRadius: 36,
                            alignItems: "center",
                            justifyContent: "center",
                          }}
                        >
                          <Ionicons name="backspace-outline" size={24} color={tokens.textPrimary} />
                        </TouchableOpacity>
                      );
                    }
                    return (
                      <TouchableOpacity
                        key={key}
                        activeOpacity={0.7}
                        onPress={() => handleModalKey(key)}
                        style={{
                          width: 72,
                          height: 72,
                          borderRadius: 36,
                          backgroundColor: tokens.background,
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text
                          style={[typography.screenTitle, { fontSize: 24, color: tokens.textPrimary }]}
                        >
                          {key}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              ))}
            </View>
          </View>
        </View>
      </Modal>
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

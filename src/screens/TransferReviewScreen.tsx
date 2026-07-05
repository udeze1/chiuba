import {
  View,
  Text,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import * as LocalAuthentication from "expo-local-authentication";
import { generateReference } from "../data/mockData";
import type { RootStackScreenProps } from "../navigation/types";

const cardShadow = {
  shadowColor: "#000",
  shadowOpacity: 0.06,
  shadowRadius: 12,
  shadowOffset: { width: 0, height: 3 },
  elevation: 3,
};

const greenButtonShadow = {
  shadowColor: "#07B33B",
  shadowOpacity: 0.4,
  shadowRadius: 10,
  shadowOffset: { width: 0, height: 4 },
  elevation: 6,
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
  const { type, bankName, accountNumber, accountName, amount, narration } = route.params;
  const [processing, setProcessing] = useState(false);
  const [pinModalVisible, setPinModalVisible] = useState(false);
  const [modalPin, setModalPin] = useState<string[]>([]);
  const [pinError, setPinError] = useState("");

  const formattedAmount =
    "₦" + parseFloat(amount).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fee = type === "chiuba" ? "Free" : "₦10.00";

  function handleConfirm() {
    setProcessing(true);
    setTimeout(() => {
      setProcessing(false);
      navigation.replace("TransferSuccess", {
        type,
        accountName,
        amount,
        reference: generateReference(),
      });
    }, 2000);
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
    <SafeAreaView className="flex-1 bg-gray-50" edges={["top"]}>
      {/* Header */}
      <View className="bg-white border-b border-gray-100 px-5 pt-4 pb-4">
        <View className="flex-row items-center justify-between">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="h-11 w-11 items-center justify-center"
            hitSlop={8}
          >
            <Ionicons name="arrow-back" size={26} color="#111827" />
          </TouchableOpacity>
          <Text className="text-xl font-bold text-[#0B5D2A]">Review Transfer</Text>
          <View className="w-11" />
        </View>
      </View>

      <View className="flex-1 px-5 pt-6">
        {/* Amount Display Card */}
        <View
          className="bg-white rounded-2xl p-5 items-center mb-6"
          style={cardShadow}
        >
          <View className="h-20 w-20 rounded-full bg-green-50 items-center justify-center mb-4">
            <Ionicons
              name={type === "chiuba" ? "send" : "business"}
              size={34}
              color="#07B33B"
            />
          </View>
          <Text className="text-base text-gray-500 mb-2">You are sending</Text>
          <Text className="text-3xl font-bold text-gray-900">{formattedAmount}</Text>
        </View>

        {/* Detail Summary Card */}
        <View className="bg-green-50 rounded-2xl p-5 border border-green-100">
          <DetailRow label="To" value={accountName} />
          <DetailRow
            label={type === "chiuba" ? "CHiUBA ID" : "Account Number"}
            value={accountNumber}
          />
          {bankName && <DetailRow label="Bank" value={bankName} />}
          {narration && <DetailRow label="Narration" value={narration} />}
          <DetailRow label="Fee" value={fee} />
          <View className="border-b border-gray-200 my-1" />
          <DetailRow
            label="Total"
            value={
              type === "chiuba"
                ? formattedAmount
                : `₦${(parseFloat(amount) + 10).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`
            }
            bold
          />
        </View>

        <View className="flex-1" />
      </View>

      {/* Bottom Button */}
      <View className="bg-white border-t border-gray-100 px-5 pb-8 pt-4">
        <TouchableOpacity
          className="rounded-2xl py-5 bg-green-500 flex-row items-center justify-center"
          onPress={handleAuth}
          disabled={processing}
          activeOpacity={0.8}
          style={greenButtonShadow}
        >
          {processing ? (
            <ActivityIndicator color="white" />
          ) : (
            <>
              <Text className="text-lg font-bold text-white mr-2">Confirm Transfer</Text>
              <Ionicons name="lock-closed" size={18} color="white" />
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
              backgroundColor: "#fff",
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
                backgroundColor: "#E5E7EB",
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
                <Text style={{ fontSize: 19, fontWeight: "800", color: "#0B5D2A" }}>
                  Confirm with PIN
                </Text>
                <Text style={{ fontSize: 13, color: "#6B7280", marginTop: 3 }}>
                  Enter your 4-digit transaction PIN
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setPinModalVisible(false)}
                style={{
                  height: 36,
                  width: 36,
                  borderRadius: 18,
                  backgroundColor: "#F3F4F6",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <Ionicons name="close" size={20} color="#6B7280" />
              </TouchableOpacity>
            </View>

            {/* Amount reminder */}
            <View
              style={{
                backgroundColor: "#EAF9EF",
                borderRadius: 14,
                paddingVertical: 12,
                paddingHorizontal: 16,
                marginTop: 16,
                marginBottom: 24,
                flexDirection: "row",
                alignItems: "center",
              }}
            >
              <Ionicons name="shield-checkmark-outline" size={18} color="#07B33B" />
              <Text
                style={{ fontSize: 14, fontWeight: "600", color: "#0B5D2A", marginLeft: 10 }}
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
                      backgroundColor: i < modalPin.length ? "#07B33B" : "#E5E7EB",
                      transform: [{ scale: i < modalPin.length ? 1.2 : 1 }],
                    }}
                  />
                ))}
              </View>
              {pinError ? (
                <Text
                  style={{
                    fontSize: 13,
                    color: "#DC2626",
                    fontWeight: "600",
                    marginTop: 10,
                  }}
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
                          <Ionicons name="backspace-outline" size={24} color="#1F2937" />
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
                          backgroundColor: "#F5F5F7",
                          alignItems: "center",
                          justifyContent: "center",
                        }}
                      >
                        <Text
                          style={{ fontSize: 24, fontWeight: "600", color: "#1F2937" }}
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
}: {
  label: string;
  value: string;
  bold?: boolean;
}) {
  return (
    <View className="flex-row items-center justify-between py-4 border-b border-gray-100 last:border-b-0">
      <Text className="text-base text-gray-500">{label}</Text>
      <Text
        className={`text-base ${bold ? "font-bold text-gray-900" : "font-bold text-gray-900"}`}
      >
        {value}
      </Text>
    </View>
  );
}

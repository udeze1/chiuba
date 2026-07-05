import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { WALLET_BALANCE } from "../../data/groupSavingsData";

const QUICK_AMOUNTS = [1000, 2000, 5000, 10000, 20000, 50000];

const CONTRIBUTION_AMOUNT = 5000;
const NEXT_DEBIT_DATE = "Mar 31, 2026";
const NEXT_DEBIT_WEEK = 8;
const GROUP_NAME = "Ogbete Market Traders";
const LINKED_BANK = "Zenith Bank  ••••1234";

export function AddMoneyGroupScreen({
  navigation,
}: RootStackScreenProps<"AddMoneyGroup">) {
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");

  const isBalanceLow = WALLET_BALANCE < CONTRIBUTION_AMOUNT;
  const resolvedAmount = selectedAmount ?? (customAmount ? parseInt(customAmount.replace(/,/g, ""), 10) : 0);

  const handleAmountSelect = (amt: number) => {
    setSelectedAmount(amt);
    setCustomAmount("");
  };

  const handleCustomChange = (text: string) => {
    const cleaned = text.replace(/[^0-9]/g, "");
    setCustomAmount(cleaned);
    setSelectedAmount(null);
  };

  const handleAddMoney = () => {
    if (!resolvedAmount || resolvedAmount < 100) {
      Alert.alert("Enter amount", "Please enter a valid amount to add.");
      return;
    }
    Alert.alert(
      "Confirm Top-up",
      `Add ₦${resolvedAmount.toLocaleString()} to your CHiUBA wallet from ${LINKED_BANK}?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Confirm",
          onPress: () => {
            navigation.goBack();
          },
        },
      ]
    );
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: "#F9FAFB" }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header */}
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            paddingHorizontal: 20,
            paddingTop: 8,
            paddingBottom: 14,
            backgroundColor: "#fff",
            borderBottomWidth: 1,
            borderBottomColor: "#F3F4F6",
          }}
        >
          <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
            <Ionicons name="arrow-back" size={24} color="#1A1A1A" />
          </TouchableOpacity>
          <Text
            style={{
              flex: 1,
              textAlign: "center",
              fontSize: 18,
              fontWeight: "700",
              color: "#0B5D2A",
              marginRight: 24,
            }}
          >
            Add Money
          </Text>
        </View>

        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ padding: 20, paddingBottom: 48 }}
          keyboardShouldPersistTaps="handled"
        >
          {/* Wallet Balance Card */}
          <View
            style={{
              backgroundColor: "#07B33B",
              borderRadius: 20,
              padding: 20,
              marginBottom: 16,
            }}
          >
            <Text style={{ fontSize: 13, color: "rgba(255,255,255,0.8)", fontWeight: "600" }}>
              CHiUBA Wallet Balance
            </Text>
            <Text style={{ fontSize: 36, fontWeight: "800", color: "#fff", marginTop: 4 }}>
              ₦{WALLET_BALANCE.toLocaleString()}
            </Text>
            <View style={{ flexDirection: "row", alignItems: "center", marginTop: 10 }}>
              <View
                style={{
                  paddingHorizontal: 10,
                  paddingVertical: 4,
                  borderRadius: 20,
                  backgroundColor: isBalanceLow ? "#FEF3C7" : "rgba(255,255,255,0.2)",
                }}
              >
                <Text
                  style={{
                    fontSize: 12,
                    fontWeight: "700",
                    color: isBalanceLow ? "#B45309" : "#fff",
                  }}
                >
                  {isBalanceLow ? "⚠ Low balance" : "✓ Sufficient for next debit"}
                </Text>
              </View>
            </View>
          </View>

          {/* Auto-debit Reminder */}
          <View
            style={{
              backgroundColor: isBalanceLow ? "#FFF7ED" : "#EAF9EF",
              borderRadius: 16,
              padding: 16,
              marginBottom: 24,
              borderWidth: 1,
              borderColor: isBalanceLow ? "#FDE68A" : "#D4F0DD",
              flexDirection: "row",
              alignItems: "flex-start",
            }}
          >
            <Ionicons
              name="calendar-outline"
              size={20}
              color={isBalanceLow ? "#B45309" : "#07B33B"}
              style={{ marginRight: 12, marginTop: 2 }}
            />
            <View style={{ flex: 1 }}>
              <Text
                style={{
                  fontSize: 14,
                  fontWeight: "700",
                  color: isBalanceLow ? "#92400E" : "#0B5D2A",
                }}
              >
                {isBalanceLow
                  ? `Top up before ${NEXT_DEBIT_DATE}`
                  : `You're set for Week ${NEXT_DEBIT_WEEK}`}
              </Text>
              <Text
                style={{
                  fontSize: 13,
                  color: isBalanceLow ? "#B45309" : "#07B33B",
                  marginTop: 3,
                }}
              >
                ₦{CONTRIBUTION_AMOUNT.toLocaleString()} auto-debit · {NEXT_DEBIT_DATE}
              </Text>
              <Text style={{ fontSize: 12, color: "#6B7280", marginTop: 2 }}>
                {GROUP_NAME}
              </Text>
            </View>
          </View>

          {/* Amount Label */}
          <Text
            style={{ fontSize: 16, fontWeight: "700", color: "#1F2937", marginBottom: 14 }}
          >
            How much do you want to add?
          </Text>

          {/* Quick Amount Grid */}
          <View
            style={{
              flexDirection: "row",
              flexWrap: "wrap",
              gap: 10,
              marginBottom: 16,
            }}
          >
            {QUICK_AMOUNTS.map((amt) => {
              const isSelected = selectedAmount === amt;
              return (
                <TouchableOpacity
                  key={amt}
                  activeOpacity={0.7}
                  onPress={() => handleAmountSelect(amt)}
                  style={{
                    width: "30.5%",
                    paddingVertical: 14,
                    borderRadius: 14,
                    alignItems: "center",
                    backgroundColor: isSelected ? "#EAF9EF" : "#fff",
                    borderWidth: 1.5,
                    borderColor: isSelected ? "#07B33B" : "#D4F0DD",
                  }}
                >
                  <Text
                    style={{
                      fontSize: 14,
                      fontWeight: "700",
                      color: isSelected ? "#07B33B" : "#1F2937",
                    }}
                  >
                    ₦{amt.toLocaleString()}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Custom Amount */}
          <View
            style={{
              backgroundColor: "#fff",
              borderRadius: 14,
              borderWidth: 1.5,
              borderColor: customAmount ? "#07B33B" : "#D4F0DD",
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: 16,
              paddingVertical: 14,
              marginBottom: 24,
            }}
          >
            <Text style={{ fontSize: 16, fontWeight: "700", color: "#9CA3AF", marginRight: 6 }}>
              ₦
            </Text>
            <TextInput
              placeholder="Enter custom amount"
              placeholderTextColor="#9CA3AF"
              keyboardType="numeric"
              value={customAmount ? parseInt(customAmount).toLocaleString() : ""}
              onChangeText={handleCustomChange}
              style={{ flex: 1, fontSize: 15, color: "#1F2937" }}
            />
          </View>

          {/* From Account */}
          <Text
            style={{ fontSize: 16, fontWeight: "700", color: "#1F2937", marginBottom: 12 }}
          >
            From
          </Text>
          <TouchableOpacity
            activeOpacity={0.7}
            style={{
              backgroundColor: "#fff",
              borderRadius: 16,
              borderWidth: 1,
              borderColor: "#D4F0DD",
              flexDirection: "row",
              alignItems: "center",
              padding: 16,
              marginBottom: 32,
            }}
          >
            <View
              style={{
                width: 42,
                height: 42,
                borderRadius: 12,
                backgroundColor: "#EAF9EF",
                alignItems: "center",
                justifyContent: "center",
                marginRight: 14,
              }}
            >
              <Ionicons name="card-outline" size={20} color="#07B33B" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: "700", color: "#1F2937" }}>
                {LINKED_BANK}
              </Text>
              <Text style={{ fontSize: 13, color: "#6B7280", marginTop: 2 }}>
                Linked bank account
              </Text>
            </View>
            <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
          </TouchableOpacity>

          {/* Add Money Button */}
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={handleAddMoney}
            style={{
              backgroundColor: resolvedAmount >= 100 ? "#07B33B" : "#D4F0DD",
              borderRadius: 18,
              paddingVertical: 17,
              alignItems: "center",
              marginBottom: 16,
            }}
          >
            <Text
              style={{
                fontSize: 17,
                fontWeight: "700",
                color: resolvedAmount >= 100 ? "#fff" : "#9CA3AF",
              }}
            >
              {resolvedAmount >= 100
                ? `Add ₦${resolvedAmount.toLocaleString()}`
                : "Add Money"}
            </Text>
          </TouchableOpacity>

          {/* Disclaimer */}
          <View style={{ alignItems: "center", paddingHorizontal: 8 }}>
            <Text style={{ fontSize: 12, color: "#9CA3AF", textAlign: "center", lineHeight: 18 }}>
              Funds will be credited to your CHiUBA wallet instantly.
            </Text>
            <Text style={{ fontSize: 12, color: "#9CA3AF", textAlign: "center", lineHeight: 18, marginTop: 2 }}>
              Your ₦{CONTRIBUTION_AMOUNT.toLocaleString()} contribution will be auto-debited on {NEXT_DEBIT_DATE}. No action needed.
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

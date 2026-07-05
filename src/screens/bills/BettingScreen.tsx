import { useState } from "react";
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
import { PaymentModal } from "../../components/bills/PaymentModal";
import { BOOKMAKERS, BETTING_AMOUNTS, WALLET_BALANCE_BILLS } from "../../data/billsData";
import type { Bookmaker } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";

export function BettingScreen({ navigation }: RootStackScreenProps<"Betting">) {
  const [selectedBookmaker, setSelectedBookmaker] = useState<Bookmaker>(BOOKMAKERS[2]);
  const [accountId, setAccountId] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [showBookmakerPicker, setShowBookmakerPicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);

  const amount = selectedAmount || Number(customAmount) || 0;
  const canPay = amount > 0 && accountId;

  function openPayment() {
    if (!canPay) return;
    setShowPayModal(true);
  }

  function handlePay() {
    setShowPayModal(false);
    navigation.navigate("PaymentSuccess", {
      serviceName: selectedBookmaker.name,
      serviceType: "betting",
      recipientLabel: "Account ID",
      recipientValue: accountId,
      amount,
      cashbackEarned: 0,
      newBalance: WALLET_BALANCE_BILLS - amount,
    });
  }

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <KeyboardAvoidingView
        className="flex-1"
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <View className="bg-white px-5 pt-4 pb-4 flex-row items-center justify-between border-b border-gray-100">
          <TouchableOpacity
            onPress={() => navigation.goBack()}
            className="flex-row items-center"
          >
            <Ionicons name="arrow-back" size={26} color="#111" />
            <Text className="text-xl font-bold text-[#0B5D2A] ml-4">
              Betting
            </Text>
          </TouchableOpacity>
          <TouchableOpacity>
            <Text className="text-lg font-bold text-green-500">History</Text>
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1 px-5"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingTop: 16, paddingBottom: 16 }}
        >

          {/* Bookmaker Selector */}
          <Text className="text-xl font-bold text-gray-900 mb-3">
            Select Bookmaker
          </Text>
          <TouchableOpacity
            className="flex-row items-center justify-between bg-green-50 rounded-2xl px-5 py-4 border border-green-100 mb-5"
            onPress={() => setShowBookmakerPicker(!showBookmakerPicker)}
          >
            <View className="flex-row items-center">
              <View
                className="h-14 w-14 rounded-xl items-center justify-center mr-4"
                style={{ backgroundColor: selectedBookmaker.color }}
              >
                <Text className="text-white text-lg font-bold">
                  {selectedBookmaker.name.slice(0, 2).toUpperCase()}
                </Text>
              </View>
              <Text className="text-xl font-bold text-gray-900">
                {selectedBookmaker.name}
              </Text>
            </View>
            <Ionicons name="chevron-down" size={20} color="#6B7280" />
          </TouchableOpacity>

          {showBookmakerPicker && (
            <View
              className="bg-white rounded-2xl mb-6 border border-gray-200 overflow-hidden"
              style={{ shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
            >
              {BOOKMAKERS.map((bk, i) => (
                <TouchableOpacity
                  key={bk.id}
                  className={`flex-row items-center px-5 py-4 ${
                    i < BOOKMAKERS.length - 1
                      ? "border-b border-gray-100"
                      : ""
                  } ${selectedBookmaker.id === bk.id ? "bg-green-50" : ""}`}
                  onPress={() => {
                    setSelectedBookmaker(bk);
                    setShowBookmakerPicker(false);
                  }}
                >
                  <View
                    className="h-14 w-14 rounded-xl items-center justify-center mr-4"
                    style={{ backgroundColor: bk.color }}
                  >
                    <Text className="text-white text-lg font-bold">
                      {bk.name.slice(0, 2).toUpperCase()}
                    </Text>
                  </View>
                  <Text className="text-xl font-bold text-gray-900 flex-1">
                    {bk.name}
                  </Text>
                  {selectedBookmaker.id === bk.id && (
                    <Ionicons
                      name="checkmark-circle"
                      size={24}
                      color="#07B33B"
                    />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Account ID */}
          <Text className="text-xl font-bold text-gray-900 mb-3">
            Wallet / Account ID
          </Text>
          <View className="flex-row items-center bg-green-50 rounded-2xl px-5 py-4 border border-green-100 mb-8">
            <TextInput
              className="flex-1 text-lg text-gray-900 font-semibold"
              placeholder="Enter your account ID"
              placeholderTextColor="#9CA3AF"
              keyboardType="number-pad"
              value={accountId}
              onChangeText={setAccountId}
              maxLength={12}
            />
            <Ionicons name="person-outline" size={22} color="#9CA3AF" />
          </View>

          {/* Amount + Pay */}
          <View className="flex-row items-center gap-3 mb-5">
            <View className="flex-1 flex-row items-center bg-green-50 rounded-2xl px-5 py-4 border border-green-100">
              <Text className="text-lg text-gray-400 mr-2 font-semibold">₦</Text>
              <TextInput
                className="flex-1 text-lg text-gray-900 font-semibold"
                placeholder="Enter amount"
                placeholderTextColor="#9CA3AF"
                keyboardType="number-pad"
                value={customAmount}
                onChangeText={(text) => {
                  setCustomAmount(text.replace(/\D/g, ""));
                  setSelectedAmount(null);
                }}
              />
            </View>
            <TouchableOpacity
              className={`rounded-2xl px-8 py-4 ${
                canPay ? "bg-green-500" : "bg-gray-200"
              }`}
              onPress={openPayment}
              activeOpacity={canPay ? 0.8 : 1}
            >
              <Text
                className={`text-lg font-bold ${
                  canPay ? "text-white" : "text-gray-400"
                }`}
              >
                Pay
              </Text>
            </TouchableOpacity>
          </View>

          {/* Quick Amount Chips */}
          <View className="flex-row gap-3">
            {BETTING_AMOUNTS.map((amt) => {
              const isSelected = selectedAmount === amt;
              return (
                <TouchableOpacity
                  key={amt}
                  className={`flex-1 py-3.5 rounded-2xl items-center border-2 ${
                    isSelected
                      ? "bg-green-500 border-green-500"
                      : "bg-white border-green-100"
                  }`}
                  onPress={() => {
                    setSelectedAmount(amt);
                    setCustomAmount("");
                  }}
                  activeOpacity={0.7}
                >
                  <Text
                    className={`text-lg font-bold ${
                      isSelected ? "text-white" : "text-gray-900"
                    }`}
                  >
                    ₦{amt.toLocaleString()}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text className="text-base text-gray-400 mt-4">
            Enter amount or select quick amount
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>

      <PaymentModal
        visible={showPayModal}
        onClose={() => setShowPayModal(false)}
        onPay={handlePay}
        amount={amount}
        cashback={0}
        details={[
          { label: "Bookmaker", value: selectedBookmaker.name },
          { label: "Account ID", value: accountId },
          { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
        ]}
      />
    </SafeAreaView>
  );
}

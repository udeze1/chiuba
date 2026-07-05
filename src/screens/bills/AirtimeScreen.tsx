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
import { CashbackBanner } from "../../components/bills/CashbackBanner";
import { PaymentModal } from "../../components/bills/PaymentModal";
import { NETWORKS, AIRTIME_AMOUNTS, CASHBACK_PERCENT, WALLET_BALANCE_BILLS } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";

export function AirtimeScreen({ navigation }: RootStackScreenProps<"Airtime">) {
  const [selectedNetwork, setSelectedNetwork] = useState(NETWORKS[0]);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [selectedAmount, setSelectedAmount] = useState<number | null>(null);
  const [customAmount, setCustomAmount] = useState("");
  const [showNetworkPicker, setShowNetworkPicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);

  const amount = selectedAmount || Number(customAmount) || 0;
  const cashback = Math.round(amount * (CASHBACK_PERCENT / 100));

  function openPayment() {
    if (!amount || !phoneNumber) return;
    setShowPayModal(true);
  }

  function handlePay() {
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
              Airtime
            </Text>
          </TouchableOpacity>
          <TouchableOpacity>
            <Text className="text-base font-bold text-green-500">History</Text>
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
            className="mx-5 bg-white rounded-2xl p-5"
            style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center gap-3">
              <TouchableOpacity
                className="flex-row items-center bg-green-50 rounded-2xl px-4 py-3.5 border border-green-100"
                onPress={() => setShowNetworkPicker(!showNetworkPicker)}
              >
                <View
                  className="h-10 w-10 rounded-full items-center justify-center mr-2"
                  style={{ backgroundColor: selectedNetwork.color }}
                >
                  <Text className="text-white text-base font-bold">
                    {selectedNetwork.name.charAt(0)}
                  </Text>
                </View>
                <Text className="text-lg font-bold text-gray-900 mr-1">
                  {selectedNetwork.name}
                </Text>
                <Ionicons name="chevron-down" size={18} color="#6B7280" />
              </TouchableOpacity>

              <View className="flex-1 flex-row items-center bg-green-50 rounded-2xl px-4 py-3.5 border border-green-100">
                <TextInput
                  className="flex-1 text-lg text-gray-900 font-semibold"
                  placeholder="Mobile Number"
                  placeholderTextColor="#BDBDBD"
                  keyboardType="phone-pad"
                  value={phoneNumber}
                  onChangeText={setPhoneNumber}
                  maxLength={11}
                />
                <Ionicons name="person-circle-outline" size={26} color="#BDBDBD" />
              </View>
            </View>

            {showNetworkPicker && (
              <View className="mt-4 border-t border-gray-100 pt-3">
                {NETWORKS.map((net) => (
                  <TouchableOpacity
                    key={net.id}
                    className={`flex-row items-center px-4 py-3.5 rounded-xl ${
                      selectedNetwork.id === net.id ? "bg-green-50" : ""
                    }`}
                    onPress={() => {
                      setSelectedNetwork(net);
                      setShowNetworkPicker(false);
                    }}
                  >
                    <View
                      className="h-11 w-11 rounded-full mr-4 items-center justify-center"
                      style={{ backgroundColor: net.color }}
                    >
                      <Text className="text-white text-base font-bold">
                        {net.name.charAt(0)}
                      </Text>
                    </View>
                    <Text className="text-lg font-bold text-gray-900 flex-1">
                      {net.name}
                    </Text>
                    {selectedNetwork.id === net.id && (
                      <Ionicons name="checkmark-circle" size={24} color="#07B33B" />
                    )}
                  </TouchableOpacity>
                ))}
              </View>
            )}
          </View>

          {/* Amount Grid */}
          <View
            className="mx-5 mt-4 bg-white rounded-2xl p-5"
            style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <Text className="text-lg font-bold text-gray-900 mb-4">
              Select Amount
            </Text>

            <View className="flex-row flex-wrap" style={{ gap: 10 }}>
              {AIRTIME_AMOUNTS.map((amt) => {
                const cb = Math.round(amt * (CASHBACK_PERCENT / 100));
                const isSelected = selectedAmount === amt;
                return (
                  <TouchableOpacity
                    key={amt}
                    className={`rounded-2xl py-4 items-center ${
                      isSelected
                        ? "bg-green-500"
                        : "bg-green-50 border border-green-100"
                    }`}
                    style={{ width: "31%" }}
                    onPress={() => {
                      setSelectedAmount(amt);
                      setCustomAmount("");
                    }}
                    activeOpacity={0.7}
                  >
                    <Text
                      className={`text-xs font-bold mb-1 ${
                        isSelected ? "text-green-200" : "text-green-500"
                      }`}
                    >
                      +₦{cb}
                    </Text>
                    <Text
                      className={`text-xl font-bold ${
                        isSelected ? "text-white" : "text-gray-900"
                      }`}
                    >
                      ₦{amt.toLocaleString()}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <View className="flex-row items-center mt-5 gap-3">
              <View className="flex-1 flex-row items-center bg-green-50 rounded-2xl px-4 py-3.5 border border-green-100">
                <Text className="text-xl text-gray-300 mr-2 font-bold">₦</Text>
                <TextInput
                  className="flex-1 text-xl text-gray-900 font-bold"
                  placeholder="Enter amount"
                  placeholderTextColor="#D1D5DB"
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
                  amount > 0 && phoneNumber ? "bg-green-500" : "bg-gray-200"
                }`}
                onPress={openPayment}
                activeOpacity={amount > 0 && phoneNumber ? 0.8 : 1}
                style={
                  amount > 0 && phoneNumber
                    ? { shadowColor: "#07B33B", shadowOpacity: 0.4, shadowRadius: 8, shadowOffset: { width: 0, height: 3 }, elevation: 4 }
                    : undefined
                }
              >
                <Text
                  className={`text-lg font-bold ${
                    amount > 0 && phoneNumber ? "text-white" : "text-gray-400"
                  }`}
                >
                  Pay
                </Text>
              </TouchableOpacity>
            </View>

            <Text className="text-sm text-gray-400 mt-3">
              Select an amount above or enter manually
            </Text>
          </View>

          {/* Wallet Balance */}
          <View
            className="mx-5 mt-4 bg-white rounded-2xl px-5 py-4 flex-row items-center justify-between"
            style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
          >
            <View className="flex-row items-center">
              <Ionicons name="wallet" size={22} color="#07B33B" />
              <Text className="text-base text-gray-500 ml-3 font-medium">Wallet Balance</Text>
            </View>
            <Text className="text-lg font-bold text-gray-900">
              ₦{WALLET_BALANCE_BILLS.toLocaleString("en-NG", { minimumFractionDigits: 2 })}
            </Text>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>

      <PaymentModal
        visible={showPayModal}
        onClose={() => setShowPayModal(false)}
        onPay={handlePay}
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

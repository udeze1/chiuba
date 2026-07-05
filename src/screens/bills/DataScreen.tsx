import { useState } from "react";
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  ScrollView,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { CashbackBanner } from "../../components/bills/CashbackBanner";
import { PaymentModal } from "../../components/bills/PaymentModal";
import { NETWORKS, DATA_BUNDLES, WALLET_BALANCE_BILLS } from "../../data/billsData";
import type { DataBundle } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";

export function DataScreen({ navigation }: RootStackScreenProps<"Data">) {
  const [selectedNetwork, setSelectedNetwork] = useState(NETWORKS[0]);
  const [phoneNumber, setPhoneNumber] = useState("");
  const [showNetworkPicker, setShowNetworkPicker] = useState(false);
  const [selectedBundle, setSelectedBundle] = useState<DataBundle | null>(null);
  const [showPayModal, setShowPayModal] = useState(false);

  function selectBundle(bundle: DataBundle) {
    setSelectedBundle(bundle);
    if (phoneNumber) {
      setShowPayModal(true);
    }
  }

  function handlePay() {
    if (!selectedBundle) return;
    setShowPayModal(false);
    navigation.navigate("PaymentSuccess", {
      serviceName: `${selectedNetwork.name} Data (${selectedBundle.size})`,
      serviceType: "data",
      recipientLabel: "Mobile Number",
      recipientValue: phoneNumber,
      amount: selectedBundle.price,
      cashbackEarned: selectedBundle.cashback,
      newBalance: WALLET_BALANCE_BILLS - selectedBundle.price,
    });
  }

  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 flex-row items-center justify-between border-b border-gray-100">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text className="text-xl font-bold text-[#0B5D2A] ml-4">Data</Text>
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
          <CashbackBanner label="On all data purchases" />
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

        {/* Bundle Grid */}
        <View
          className="mx-5 mt-4 bg-white rounded-2xl p-5"
          style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
        >
          <Text className="text-lg font-bold text-gray-900 mb-4">
            Select Bundle
          </Text>

          {!phoneNumber && (
            <View className="bg-amber-50 rounded-xl px-4 py-3 mb-4 flex-row items-center">
              <Ionicons name="information-circle" size={22} color="#F59E0B" />
              <Text className="text-base text-amber-700 ml-3 flex-1 font-medium">
                Enter phone number first, then tap a bundle
              </Text>
            </View>
          )}

          <View className="flex-row flex-wrap" style={{ gap: 10 }}>
            {DATA_BUNDLES.map((bundle) => {
              const isSelected = selectedBundle?.id === bundle.id;
              return (
                <TouchableOpacity
                  key={bundle.id}
                  className={`rounded-2xl py-4 px-2 items-center ${
                    isSelected
                      ? "bg-green-500"
                      : "bg-green-50 border border-green-100"
                  }`}
                  style={{ width: "31%" }}
                  onPress={() => selectBundle(bundle)}
                  activeOpacity={0.7}
                >
                  <Text
                    className={`text-xs font-bold ${
                      isSelected ? "text-green-200" : "text-green-500"
                    }`}
                  >
                    +₦{bundle.cashback}
                  </Text>
                  <Text
                    className={`text-xl font-bold mt-1 ${
                      isSelected ? "text-white" : "text-gray-900"
                    }`}
                  >
                    {bundle.size}
                  </Text>
                  <Text
                    className={`text-xs mt-1 font-medium ${
                      isSelected ? "text-green-200" : "text-gray-400"
                    }`}
                  >
                    {bundle.validity}
                  </Text>
                  <Text
                    className={`text-base font-bold mt-1 ${
                      isSelected ? "text-white" : "text-green-600"
                    }`}
                  >
                    ₦{bundle.price.toLocaleString()}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text className="text-sm text-gray-400 mt-4 font-medium">
            Select a bundle above to set the amount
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

      {selectedBundle && (
        <PaymentModal
          visible={showPayModal}
          onClose={() => setShowPayModal(false)}
          onPay={handlePay}
          amount={selectedBundle.price}
          cashback={selectedBundle.cashback}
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

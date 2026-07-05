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
import { TV_PROVIDERS, TV_PACKAGES, WALLET_BALANCE_BILLS } from "../../data/billsData";
import type { TvProvider, TvPackage } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";

export function TvScreen({ navigation }: RootStackScreenProps<"Tv">) {
  const [selectedProvider, setSelectedProvider] = useState<TvProvider>(TV_PROVIDERS[0]);
  const [selectedPackage, setSelectedPackage] = useState<TvPackage | null>(null);
  const [iucNumber, setIucNumber] = useState("");
  const [showProviderPicker, setShowProviderPicker] = useState(false);
  const [showPackagePicker, setShowPackagePicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);

  const packages = TV_PACKAGES.filter((p) => p.providerId === selectedProvider.id);
  const amount = selectedPackage?.price || 0;
  const canPay = amount > 0 && iucNumber.length >= 10;

  function openPayment() {
    if (!canPay) return;
    setShowPayModal(true);
  }

  function handlePay() {
    setShowPayModal(false);
    navigation.navigate("PaymentSuccess", {
      serviceName: `${selectedProvider.name} - ${selectedPackage!.name}`,
      serviceType: "tv",
      recipientLabel: "IUC Number",
      recipientValue: iucNumber,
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
            <Text className="text-xl font-bold text-[#0B5D2A] ml-4">TV</Text>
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

          {/* Provider Selector */}
          <Text className="text-lg font-bold text-gray-900 mb-3">
            Select Provider
          </Text>
          <TouchableOpacity
            className="flex-row items-center justify-between bg-green-50 rounded-2xl px-5 py-4 border border-green-100 mb-5"
            onPress={() => {
              setShowProviderPicker(!showProviderPicker);
              setShowPackagePicker(false);
            }}
          >
            <View className="flex-row items-center">
              <View className="h-12 w-12 rounded-xl bg-green-50 items-center justify-center mr-3">
                <Ionicons name="tv" size={24} color="#07B33B" />
              </View>
              <Text className="text-lg font-bold text-gray-900">
                {selectedProvider.name}
              </Text>
            </View>
            <Ionicons name="chevron-down" size={20} color="#6B7280" />
          </TouchableOpacity>

          {showProviderPicker && (
            <View
              className="bg-white rounded-2xl mb-5 border border-gray-200 overflow-hidden"
              style={{ shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
            >
              {TV_PROVIDERS.map((prov, i) => (
                <TouchableOpacity
                  key={prov.id}
                  className={`flex-row items-center px-5 py-4 ${
                    i < TV_PROVIDERS.length - 1 ? "border-b border-gray-100" : ""
                  } ${selectedProvider.id === prov.id ? "bg-green-50" : ""}`}
                  onPress={() => {
                    setSelectedProvider(prov);
                    setSelectedPackage(null);
                    setShowProviderPicker(false);
                  }}
                >
                  <View className="h-12 w-12 rounded-xl bg-green-50 items-center justify-center mr-4">
                    <Ionicons name="tv" size={24} color="#07B33B" />
                  </View>
                  <Text className="text-lg font-bold text-gray-900 flex-1">
                    {prov.name}
                  </Text>
                  {selectedProvider.id === prov.id && (
                    <Ionicons name="checkmark-circle" size={22} color="#07B33B" />
                  )}
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* Package Selector */}
          <Text className="text-lg font-bold text-gray-900 mb-3">
            Select Package
          </Text>
          <TouchableOpacity
            className="flex-row items-center justify-between bg-green-50 rounded-2xl px-5 py-4 border border-green-100 mb-5"
            onPress={() => {
              setShowPackagePicker(!showPackagePicker);
              setShowProviderPicker(false);
            }}
          >
            <Text
              className={`text-base ${
                selectedPackage ? "font-semibold text-gray-900" : "text-gray-400"
              }`}
            >
              {selectedPackage
                ? `${selectedPackage.name} — ₦${selectedPackage.price.toLocaleString()}`
                : "Choose a package"}
            </Text>
            <Ionicons name="chevron-down" size={20} color="#6B7280" />
          </TouchableOpacity>

          {showPackagePicker && (
            <View
              className="bg-white rounded-2xl mb-5 border border-gray-200 overflow-hidden"
              style={{ shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
            >
              {packages.map((pkg, i) => (
                <TouchableOpacity
                  key={pkg.id}
                  className={`flex-row items-center justify-between px-5 py-4 ${
                    i < packages.length - 1 ? "border-b border-gray-100" : ""
                  } ${selectedPackage?.id === pkg.id ? "bg-green-50" : ""}`}
                  onPress={() => {
                    setSelectedPackage(pkg);
                    setShowPackagePicker(false);
                  }}
                >
                  <Text className="text-lg font-bold text-gray-900">
                    {pkg.name}
                  </Text>
                  <Text className="text-lg font-bold text-green-600">
                    ₦{pkg.price.toLocaleString()}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          )}

          {/* IUC Number */}
          <Text className="text-lg font-bold text-gray-900 mb-3">
            Smart Card / IUC Number
          </Text>
          <View className="flex-row items-center bg-green-50 rounded-2xl px-5 py-4 border border-green-100 mb-6">
            <TextInput
              className="flex-1 text-lg text-gray-900 font-semibold"
              placeholder="Enter IUC number"
              placeholderTextColor="#9CA3AF"
              keyboardType="number-pad"
              value={iucNumber}
              onChangeText={setIucNumber}
              maxLength={14}
            />
            <Ionicons name="card-outline" size={22} color="#9CA3AF" />
          </View>

          {/* Amount display */}
          {amount > 0 && (
            <View className="bg-green-50 rounded-2xl px-5 py-4 border border-green-100 mb-2">
              <View className="flex-row items-center justify-between">
                <Text className="text-lg text-gray-500">Amount</Text>
                <Text className="text-xl font-bold text-gray-900">
                  ₦{amount.toLocaleString()}
                </Text>
              </View>
            </View>
          )}

        </ScrollView>

        <View className="px-5 pb-6 pt-3 bg-white border-t border-gray-100">
          <TouchableOpacity
            className={`rounded-2xl py-4 items-center ${
              canPay ? "bg-green-500" : "bg-gray-200"
            }`}
            onPress={openPayment}
            activeOpacity={canPay ? 0.8 : 1}
            style={
              canPay
                ? { shadowColor: "#07B33B", shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }
                : undefined
            }
          >
            <Text
              className={`text-lg font-bold ${
                canPay ? "text-white" : "text-gray-400"
              }`}
            >
              {canPay
                ? `Pay ₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`
                : "Select package & enter IUC number"}
            </Text>
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {selectedPackage && (
        <PaymentModal
          visible={showPayModal}
          onClose={() => setShowPayModal(false)}
          onPay={handlePay}
          amount={amount}
          cashback={0}
          details={[
            { label: "Provider", value: selectedProvider.name },
            { label: "Package", value: selectedPackage.name },
            { label: "IUC Number", value: iucNumber },
            { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
          ]}
        />
      )}
    </SafeAreaView>
  );
}

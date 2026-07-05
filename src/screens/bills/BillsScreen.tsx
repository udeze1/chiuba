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
import {
  BILL_CATEGORIES,
  BILL_PROVIDERS,
  WALLET_BALANCE_BILLS,
} from "../../data/billsData";
import type { BillProvider } from "../../data/billsData";
import type { RootStackScreenProps } from "../../navigation/types";

export function BillsScreen({ navigation }: RootStackScreenProps<"Bills">) {
  const [selectedCategory, setSelectedCategory] = useState(BILL_CATEGORIES[0]);
  const [selectedProvider, setSelectedProvider] = useState<BillProvider | null>(null);
  const [customerNumber, setCustomerNumber] = useState("");
  const [customAmount, setCustomAmount] = useState("");
  const [showProviderPicker, setShowProviderPicker] = useState(false);
  const [showPayModal, setShowPayModal] = useState(false);

  const providers = BILL_PROVIDERS.filter(
    (p) => p.categoryId === selectedCategory.id
  );
  const amount = Number(customAmount) || 0;
  const canPay = amount > 0 && customerNumber && selectedProvider;

  function openPayment() {
    if (!canPay) return;
    setShowPayModal(true);
  }

  function handlePay() {
    setShowPayModal(false);
    navigation.navigate("PaymentSuccess", {
      serviceName: `${selectedCategory.name} - ${selectedProvider!.name}`,
      serviceType: "bills",
      recipientLabel: "Customer Number",
      recipientValue: customerNumber,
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
            <Ionicons name="arrow-back" size={28} color="#111" />
            <Text className="text-xl font-bold text-[#0B5D2A] ml-4">Bills</Text>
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

          {/* Category Selector */}
          <Text className="text-lg font-bold text-gray-900 mb-4">
            Select Category
          </Text>
          <View className="flex-row gap-3 mb-8">
            {BILL_CATEGORIES.map((cat) => {
              const isSelected = selectedCategory.id === cat.id;
              return (
                <TouchableOpacity
                  key={cat.id}
                  className={`flex-1 items-center py-4 rounded-2xl border-2 ${
                    isSelected
                      ? "bg-green-50 border-green-500"
                      : "bg-white border-green-100"
                  }`}
                  onPress={() => {
                    setSelectedCategory(cat);
                    setSelectedProvider(null);
                  }}
                  activeOpacity={0.7}
                >
                  <Ionicons
                    name={cat.icon as keyof typeof Ionicons.glyphMap}
                    size={28}
                    color={isSelected ? "#07B33B" : "#9CA3AF"}
                  />
                  <Text
                    className={`text-sm font-bold mt-2 ${
                      isSelected ? "text-green-600" : "text-gray-500"
                    }`}
                  >
                    {cat.name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          {/* Provider Selector */}
          <Text className="text-lg font-bold text-gray-900 mb-3">
            Select Provider
          </Text>
          <TouchableOpacity
            className="flex-row items-center justify-between bg-green-50 rounded-2xl px-5 py-4 border border-green-100 mb-5"
            onPress={() => setShowProviderPicker(!showProviderPicker)}
          >
            <Text
              className={`text-base ${
                selectedProvider
                  ? "font-semibold text-gray-900"
                  : "text-gray-400"
              }`}
            >
              {selectedProvider?.name || "Choose a provider"}
            </Text>
            <Ionicons name="chevron-down" size={20} color="#6B7280" />
          </TouchableOpacity>

          {showProviderPicker && (
            <View
              className="bg-white rounded-2xl mb-5 border border-gray-200 overflow-hidden"
              style={{ shadowColor: "#000", shadowOpacity: 0.08, shadowRadius: 16, shadowOffset: { width: 0, height: 4 }, elevation: 5 }}
            >
              {providers.length > 0 ? (
                providers.map((prov, i) => (
                  <TouchableOpacity
                    key={prov.id}
                    className={`flex-row items-center justify-between px-5 py-4 ${
                      i < providers.length - 1
                        ? "border-b border-gray-100"
                        : ""
                    } ${selectedProvider?.id === prov.id ? "bg-green-50" : ""}`}
                    onPress={() => {
                      setSelectedProvider(prov);
                      setShowProviderPicker(false);
                    }}
                  >
                    <Text className="text-lg font-bold text-gray-900">
                      {prov.name}
                    </Text>
                    {selectedProvider?.id === prov.id && (
                      <Ionicons
                        name="checkmark-circle"
                        size={22}
                        color="#07B33B"
                      />
                    )}
                  </TouchableOpacity>
                ))
              ) : (
                <View className="px-5 py-4">
                  <Text className="text-base text-gray-400">
                    No providers for this category yet
                  </Text>
                </View>
              )}
            </View>
          )}

          {/* Customer Number */}
          <Text className="text-lg font-bold text-gray-900 mb-3">
            Customer Number
          </Text>
          <View className="flex-row items-center bg-green-50 rounded-2xl px-5 py-4 border border-green-100 mb-8">
            <TextInput
              className="flex-1 text-lg text-gray-900 font-semibold"
              placeholder="Enter customer number"
              placeholderTextColor="#9CA3AF"
              keyboardType="number-pad"
              value={customerNumber}
              onChangeText={setCustomerNumber}
              maxLength={13}
            />
            <Ionicons name="document-text-outline" size={22} color="#9CA3AF" />
          </View>

          {/* Amount + Pay */}
          <View className="flex-row items-center gap-3">
            <View className="flex-1 flex-row items-center bg-green-50 rounded-2xl px-5 py-4 border border-green-100">
              <Text className="text-lg text-gray-400 mr-2 font-semibold">₦</Text>
              <TextInput
                className="flex-1 text-lg text-gray-900 font-semibold"
                placeholder="Enter amount"
                placeholderTextColor="#9CA3AF"
                keyboardType="number-pad"
                value={customAmount}
                onChangeText={(text) =>
                  setCustomAmount(text.replace(/\D/g, ""))
                }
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

          <Text className="text-sm text-gray-400 mt-3">
            Enter the amount to pay your bill
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>

      {selectedProvider && (
        <PaymentModal
          visible={showPayModal}
          onClose={() => setShowPayModal(false)}
          onPay={handlePay}
          amount={amount}
          cashback={0}
          details={[
            { label: "Category", value: selectedCategory.name },
            { label: "Provider", value: selectedProvider.name },
            { label: "Customer Number", value: customerNumber },
            { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
          ]}
        />
      )}
    </SafeAreaView>
  );
}

import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  Modal,
  Switch,
  ScrollView,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { CASHBACK_BALANCE, WALLET_BALANCE_BILLS } from "../../data/billsData";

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
}

export function PaymentModal({
  visible,
  onClose,
  onPay,
  amount,
  details,
  cashback,
}: PaymentModalProps) {
  const [useCashback, setUseCashback] = useState(true);
  const hasCashback = cashback > 0;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View className="flex-1 bg-white">
        <View className="flex-row items-center justify-between px-6 pt-14 pb-2">
          <Text className="text-lg font-medium text-gray-400">Pay</Text>
          <TouchableOpacity
            onPress={onClose}
            className="h-10 w-10 rounded-full bg-gray-100 items-center justify-center"
          >
            <Ionicons name="close" size={24} color="#111" />
          </TouchableOpacity>
        </View>

        <ScrollView
          className="flex-1 px-6"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ paddingBottom: 24 }}
        >
          <View className="items-center mt-4 mb-8">
            <Text className="text-5xl font-bold text-gray-900">
              ₦{amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}
            </Text>
          </View>

          <View className="bg-green-50 rounded-2xl p-5 mb-6 border border-green-100">
            {details.map((detail, i) => (
              <View
                key={i}
                className={`flex-row items-center justify-between py-3.5 ${
                  i < details.length - 1 ? "border-b border-gray-200" : ""
                }`}
              >
                <Text className="text-base text-gray-500">{detail.label}</Text>
                <Text className="text-base font-bold text-gray-900">
                  {detail.value}
                </Text>
              </View>
            ))}
          </View>

          {hasCashback && (
            <>
              <View className="flex-row items-center justify-between mb-2">
                <View>
                  <Text className="text-base font-bold text-gray-900">
                    Use Cashback
                  </Text>
                  <Text className="text-sm text-gray-400">
                    ₦{CASHBACK_BALANCE.toFixed(2)} available
                  </Text>
                </View>
                <Switch
                  value={useCashback}
                  onValueChange={setUseCashback}
                  trackColor={{ false: "#E5E7EB", true: "#07B33B" }}
                  thumbColor="#fff"
                />
              </View>
              <Text className="text-base font-bold text-green-500 mb-6">
                +₦{cashback} Cashback
              </Text>
            </>
          )}

          <Text className="text-base font-bold text-gray-900 mb-3">
            Payment Method
          </Text>
          <View className="flex-row items-center bg-green-50 rounded-2xl p-5 border-2 border-green-100">
            <Ionicons name="wallet" size={24} color="#07B33B" />
            <View className="flex-1 ml-4">
              <Text className="text-base font-bold text-gray-900">
                Available Balance
              </Text>
              <Text className="text-sm text-gray-500">
                ₦{WALLET_BALANCE_BILLS.toLocaleString("en-NG", { minimumFractionDigits: 2 })}
              </Text>
            </View>
            <Ionicons name="checkmark-circle" size={28} color="#07B33B" />
          </View>
        </ScrollView>

        <View className="px-6 pb-10 pt-4 bg-white border-t border-gray-100">
          <TouchableOpacity
            className="bg-green-500 rounded-2xl py-5 items-center"
            onPress={onPay}
            activeOpacity={0.8}
            style={{ shadowColor: "#07B33B", shadowOpacity: 0.4, shadowRadius: 10, shadowOffset: { width: 0, height: 4 }, elevation: 6 }}
          >
            <Text className="text-white text-lg font-bold">
              Pay ₦{amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}
            </Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

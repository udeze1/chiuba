import { useEffect, useRef } from "react";
import { View, Text, TouchableOpacity, Animated } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

function DetailRow({
  label,
  value,
  valueColor,
}: {
  label: string;
  value: string;
  valueColor?: string;
}) {
  return (
    <View className="flex-row items-center justify-between py-4 border-b border-gray-100">
      <Text className="text-base text-gray-500">{label}</Text>
      <Text
        className="text-base font-bold"
        style={{ color: valueColor || "#111" }}
      >
        {value}
      </Text>
    </View>
  );
}

export function PaymentSuccessScreen({
  navigation,
  route,
}: RootStackScreenProps<"PaymentSuccess">) {
  const {
    serviceName,
    recipientLabel,
    recipientValue,
    amount,
    cashbackEarned,
    newBalance,
  } = route.params;

  const scaleAnim = useRef(new Animated.Value(0)).current;
  const fadeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.sequence([
      Animated.spring(scaleAnim, {
        toValue: 1,
        tension: 50,
        friction: 6,
        useNativeDriver: true,
      }),
      Animated.timing(fadeAnim, {
        toValue: 1,
        duration: 400,
        useNativeDriver: true,
      }),
    ]).start();
  }, []);

  const serviceMessage = serviceName.toLowerCase().includes("airtime")
    ? "You have successfully purchased airtime."
    : serviceName.toLowerCase().includes("data")
      ? "You have successfully purchased data."
      : `You have successfully paid for ${serviceName}.`;

  return (
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-1 items-center justify-center px-6">
        <Animated.View
          style={{ transform: [{ scale: scaleAnim }] }}
          className="h-28 w-28 rounded-full bg-green-500 items-center justify-center mb-8"
        >
          <Ionicons name="checkmark" size={56} color="#fff" />
        </Animated.View>

        <Animated.View
          style={{ opacity: fadeAnim }}
          className="items-center w-full"
        >
          <Text className="text-3xl font-bold text-gray-900">
            Payment Successful!
          </Text>
          <Text className="text-base text-gray-500 mt-2 text-center">
            {serviceMessage}
          </Text>

          <View className="w-full bg-green-50 rounded-2xl p-6 mt-8 border border-green-100">
            <DetailRow label={recipientLabel} value={recipientValue} />
            <DetailRow
              label="Amount"
              value={`₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
            />
            <DetailRow
              label="Cashback Earned"
              value={`+₦${cashbackEarned.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
              valueColor="#07B33B"
            />
            <DetailRow
              label="New Balance"
              value={`₦${newBalance.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
            />
          </View>
        </Animated.View>
      </View>

      <View className="px-6 pb-8">
        <TouchableOpacity
          className="bg-green-500 rounded-2xl py-5 items-center mb-3"
          onPress={() =>
            navigation.reset({
              index: 0,
              routes: [{ name: "MainTabs" }],
            })
          }
          activeOpacity={0.8}
        >
          <Text className="text-white text-lg font-bold">Done</Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="py-3 items-center"
          activeOpacity={0.7}
          onPress={() =>
            navigation.navigate("Receipt", {
              transactionType: serviceName,
              amount: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`,
              isCredit: false,
              status: "successful",
              iconName: "flash-outline",
              iconBg: "#EAF9EF",
              iconColor: "#07B33B",
              fields: [
                { label: recipientLabel, value: recipientValue },
                { label: "Amount", value: `₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
                { label: "Cashback earned", value: `+₦${cashbackEarned.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`, valueColor: "#07B33B" },
                { label: "New balance", value: `₦${newBalance.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
              ],
              reference: "CHB" + Math.random().toString(36).substring(2, 12).toUpperCase(),
              timestamp: new Date().toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }),
            })
          }
        >
          <Text className="text-base font-bold text-green-500">
            View Receipt
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

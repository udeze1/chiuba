import { useEffect, useRef } from "react";
import { View, Text, TouchableOpacity, Animated } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function DetailRow({
  label,
  value,
  valueColor,
  tokens,
}: {
  label: string;
  value: string;
  valueColor?: string;
  tokens: ThemeTokens;
}) {
  return (
    <View className="flex-row items-center justify-between py-4" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <Text style={[typography.body, { color: tokens.textSecondary }]}>{label}</Text>
      <Text
        style={[typography.cardTitle, { color: valueColor || tokens.textPrimary }]}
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
  const { tokens } = useTheme();
  const {
    serviceName,
    recipientLabel,
    recipientValue,
    amount,
    cashbackEarned,
    newBalance,
    reference,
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
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-1 items-center justify-center px-6">
        <Animated.View
          style={{ transform: [{ scale: scaleAnim }], backgroundColor: tokens.primary }}
          className="h-28 w-28 rounded-full items-center justify-center mb-8"
        >
          <Ionicons name="checkmark" size={56} color={tokens.onPrimary} />
        </Animated.View>

        <Animated.View
          style={{ opacity: fadeAnim }}
          className="items-center w-full"
        >
          <Text style={[typography.display, { fontSize: 30, lineHeight: 36, color: tokens.textPrimary }]}>
            Payment Successful!
          </Text>
          <Text style={[typography.body, { marginTop: 8, textAlign: "center", color: tokens.textSecondary }]}>
            {serviceMessage}
          </Text>

          <View className="w-full rounded-2xl p-6 mt-8" style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}>
            <DetailRow label={recipientLabel} value={recipientValue} tokens={tokens} />
            <DetailRow
              label="Amount"
              value={`₦${amount.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
              tokens={tokens}
            />
            {cashbackEarned > 0 && (
              <DetailRow
                label="Cashback Earned"
                value={`+₦${cashbackEarned.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
                valueColor={tokens.primary}
                tokens={tokens}
              />
            )}
            <DetailRow
              label="New Balance"
              value={`₦${newBalance.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`}
              tokens={tokens}
            />
          </View>
        </Animated.View>
      </View>

      <View className="px-6 pb-8">
        <TouchableOpacity
          className="rounded-full py-5 items-center mb-3"
          style={{ backgroundColor: tokens.primary }}
          onPress={() =>
            navigation.reset({
              index: 0,
              routes: [{ name: "MainTabs" }],
            })
          }
          activeOpacity={0.8}
        >
          <Text style={[typography.button, { color: tokens.onPrimary }]}>Done</Text>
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
                ...(cashbackEarned > 0
                  ? [{ label: "Cashback earned", value: `+₦${cashbackEarned.toLocaleString("en-NG", { minimumFractionDigits: 2 })}`, valueColor: "#07B33B" }]
                  : []),
                { label: "New balance", value: `₦${newBalance.toLocaleString("en-NG", { minimumFractionDigits: 2 })}` },
              ],
              reference,
              timestamp: new Date().toLocaleString("en-NG", { dateStyle: "medium", timeStyle: "short" }),
            })
          }
        >
          <Text style={[typography.button, { color: tokens.primary }]}>
            View Receipt
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

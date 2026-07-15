import { useEffect, useRef } from "react";
import { View, Text, TouchableOpacity, Animated } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function SuccessDetail({
  label,
  value,
  tokens,
}: {
  label: string;
  value: string;
  tokens: ThemeTokens;
}) {
  return (
    <View className="flex-row items-center justify-between py-3.5" style={{ borderBottomWidth: 1, borderBottomColor: tokens.border }}>
      <Text style={[typography.body, { color: tokens.textSecondary }]}>{label}</Text>
      <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{value}</Text>
    </View>
  );
}

export function JoinSuccessScreen({
  navigation,
  route,
}: RootStackScreenProps<"JoinSuccess">) {
  const { tokens } = useTheme();
  const {
    groupId,
    position,
    expectedPayout,
    payoutDate,
    firstDebit,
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

  const groupName = "Ogbete Market Traders";

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-1 items-center justify-center px-5">
        <Animated.View
          style={{ transform: [{ scale: scaleAnim }], backgroundColor: tokens.primary }}
          className="h-28 w-28 rounded-full items-center justify-center mb-6"
        >
          <Ionicons name="checkmark" size={56} color={tokens.onPrimary} />
        </Animated.View>

        <Animated.View style={{ opacity: fadeAnim }} className="items-center w-full">
          <Text style={[typography.display, { fontSize: 30, lineHeight: 36, textAlign: "center", color: tokens.textPrimary }]}>
            You're in!
          </Text>
          <Text style={[typography.body, { marginTop: 8, textAlign: "center", color: tokens.textSecondary }]}>
            Welcome to {groupName}
          </Text>

          <View
            className="w-full rounded-2xl p-6 mt-8"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
          >
            <SuccessDetail label="Group" value={groupName} tokens={tokens} />
            <SuccessDetail label="Your Position" value={`Week ${position}`} tokens={tokens} />
            <SuccessDetail label="Expected Payout" value={expectedPayout} tokens={tokens} />
            <SuccessDetail label="Payout Date" value={payoutDate} tokens={tokens} />
            <SuccessDetail label="First Debit" value={firstDebit} tokens={tokens} />
          </View>
        </Animated.View>
      </View>

      <View className="px-5 pb-8">
        <TouchableOpacity
          className="rounded-full py-5 items-center mb-3"
          style={{
            backgroundColor: tokens.primary,
            shadowColor: tokens.primary,
            shadowOpacity: 0.4,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
            elevation: 6,
          }}
          onPress={() =>
            navigation.reset({
              index: 1,
              routes: [
                { name: "MainTabs" },
                { name: "GroupDashboard", params: { groupId } },
              ],
            })
          }
          activeOpacity={0.8}
        >
          <Text style={[typography.button, { fontSize: 18, color: tokens.onPrimary }]}>
            Go to Group
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="rounded-full py-4 items-center"
          style={{ borderWidth: 2, borderColor: tokens.primary }}
          onPress={() =>
            navigation.reset({
              index: 0,
              routes: [{ name: "MainTabs" }],
            })
          }
          activeOpacity={0.7}
        >
          <Text style={[typography.button, { fontSize: 18, color: tokens.primary }]}>
            Back Home
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

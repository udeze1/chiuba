import { useEffect, useRef } from "react";
import { View, Text, TouchableOpacity, Animated } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

function SuccessDetail({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <View className="flex-row items-center justify-between py-3.5 border-b border-gray-200">
      <Text className="text-base text-gray-500">{label}</Text>
      <Text className="text-base font-bold text-gray-900">{value}</Text>
    </View>
  );
}

export function JoinSuccessScreen({
  navigation,
  route,
}: RootStackScreenProps<"JoinSuccess">) {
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
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-1 items-center justify-center px-5">
        <Animated.View
          style={{ transform: [{ scale: scaleAnim }] }}
          className="h-28 w-28 rounded-full bg-green-500 items-center justify-center mb-6"
        >
          <Ionicons name="checkmark" size={56} color="#fff" />
        </Animated.View>

        <Animated.View style={{ opacity: fadeAnim }} className="items-center w-full">
          <Text className="text-3xl font-bold text-gray-900 text-center">
            You're in!
          </Text>
          <Text className="text-base text-gray-500 mt-2 text-center font-medium">
            Welcome to {groupName}
          </Text>

          <View
            className="w-full bg-green-50 rounded-2xl p-6 mt-8 border border-green-100"
          >
            <SuccessDetail label="Group" value={groupName} />
            <SuccessDetail label="Your Position" value={`Week ${position}`} />
            <SuccessDetail label="Expected Payout" value={expectedPayout} />
            <SuccessDetail label="Payout Date" value={payoutDate} />
            <SuccessDetail label="First Debit" value={firstDebit} />
          </View>
        </Animated.View>
      </View>

      <View className="px-5 pb-8">
        <TouchableOpacity
          className="bg-green-500 rounded-2xl py-5 items-center mb-3"
          style={{
            shadowColor: "#07B33B",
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
          <Text className="text-white text-lg font-bold">
            Go to Group
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="border-2 border-green-500 rounded-2xl py-4 items-center"
          onPress={() =>
            navigation.reset({
              index: 0,
              routes: [{ name: "MainTabs" }],
            })
          }
          activeOpacity={0.7}
        >
          <Text className="text-lg font-bold text-green-500">
            Back Home
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

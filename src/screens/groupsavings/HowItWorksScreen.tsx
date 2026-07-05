import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

const BENEFITS = [
  "You join a group of trusted people",
  "Everyone contributes the same amount weekly",
  "Each week, one person gets the full pot",
  "It's automatic – no chasing, no stress",
];

function ContributionDiagram() {
  const positions = [
    { top: 10, left: "50%", translateX: -20 },
    { top: 55, right: 10 },
    { bottom: 55, right: 10 },
    { bottom: 10, left: "50%", translateX: -20 },
    { bottom: 55, left: 10 },
    { top: 55, left: 10 },
  ];

  const initials = ["EN", "AK", "MN", "CO", "NU", "CT"];

  return (
    <View className="items-center my-8">
      <View className="h-56 w-56 items-center justify-center">
        <View className="h-48 w-48 rounded-full border-2 border-dashed border-green-200 items-center justify-center">
          <View className="h-28 w-28 rounded-full bg-green-50 items-center justify-center">
            <Text className="text-xs text-gray-500 text-center leading-4">
              Everyone contributes{"\n"}the same amount{"\n"}weekly
            </Text>
          </View>
        </View>

        {positions.map((pos, i) => (
          <View
            key={i}
            className="absolute h-10 w-10 rounded-full bg-green-500 items-center justify-center border-2 border-white"
            style={{
              top: typeof pos.top === "number" ? pos.top : undefined,
              bottom: typeof pos.bottom === "number" ? pos.bottom : undefined,
              left:
                pos.left === "50%"
                  ? "50%"
                  : typeof pos.left === "number"
                    ? pos.left
                    : undefined,
              right: typeof pos.right === "number" ? pos.right : undefined,
              transform: pos.translateX
                ? [{ translateX: pos.translateX }]
                : undefined,
            }}
          >
            <Text className="text-white text-xs font-bold">{initials[i]}</Text>
          </View>
        ))}
      </View>

      <View className="flex-row items-center mt-2">
        <View className="items-center mx-6">
          <Text className="text-sm text-gray-500 text-center leading-5">
            One person gets the full pot{"\n"}every week
          </Text>
        </View>
      </View>

      <View className="flex-row mt-3">
        <Text className="text-sm text-green-600 text-center font-bold">
          Everyone gets a turn
        </Text>
      </View>
    </View>
  );
}

export function HowItWorksScreen({
  navigation,
}: RootStackScreenProps<"HowItWorks">) {
  return (
    <SafeAreaView className="flex-1 bg-gray-50">
      <View className="bg-white px-5 pt-4 pb-4 border-b border-gray-100">
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color="#111" />
          <Text className="text-xl font-bold text-gray-900 ml-4">
            Group Saving
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 24 }}
      >
        <View className="px-5 pt-8">
          <Text className="text-4xl font-bold text-green-500 leading-tight">
            Esusu without{"\n"}the wahala
          </Text>
          <Text className="text-base text-gray-500 mt-3 font-medium">
            Simple. Transparent. Trusted.
          </Text>
        </View>

        <ContributionDiagram />

        <View
          className="mx-5 bg-white rounded-2xl p-5"
          style={{
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <Text className="text-lg font-bold text-gray-900 mb-4">How it works</Text>
          {BENEFITS.map((benefit, i) => (
            <View key={i} className="flex-row items-start mb-4">
              <View className="h-8 w-8 rounded-full bg-green-50 items-center justify-center mr-3" style={{ marginTop: 1 }}>
                <Ionicons
                  name="checkmark-circle"
                  size={22}
                  color="#07B33B"
                />
              </View>
              <Text className="text-base text-gray-700 font-medium flex-1 leading-6" style={{ marginTop: 3 }}>
                {benefit}
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>

      <View className="px-5 pb-8">
        <TouchableOpacity
          className="bg-green-500 rounded-2xl py-5 items-center"
          style={{
            shadowColor: "#07B33B",
            shadowOpacity: 0.4,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
            elevation: 6,
          }}
          onPress={() => navigation.navigate("AvailableGroups")}
          activeOpacity={0.8}
        >
          <Text className="text-white text-lg font-bold">
            Find a Group
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

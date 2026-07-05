import { View, Text, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";

function PurposeCard({
  icon,
  iconBg,
  title,
  subtitle,
  onPress,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  iconBg: string;
  title: string;
  subtitle: string;
  onPress: () => void;
}) {
  return (
    <TouchableOpacity
      className="flex-row items-center bg-white rounded-2xl p-5 mb-4"
      style={{
        shadowColor: "#000",
        shadowOpacity: 0.06,
        shadowRadius: 12,
        shadowOffset: { width: 0, height: 3 },
        elevation: 3,
      }}
      onPress={onPress}
      activeOpacity={0.7}
    >
      <View
        className="h-14 w-14 rounded-2xl bg-green-50 items-center justify-center mr-4"
      >
        <Ionicons name={icon} size={28} color="#07B33B" />
      </View>
      <View className="flex-1">
        <Text className="text-xl font-bold text-gray-900">{title}</Text>
        <Text className="text-base text-gray-500 font-medium mt-1 leading-5">
          {subtitle}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={22} color="#9CA3AF" />
    </TouchableOpacity>
  );
}

export function SavingPurposeScreen({
  navigation,
}: RootStackScreenProps<"SavingPurpose">) {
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

      <View className="flex-1 px-5 pt-8">
        <Text className="text-3xl font-bold text-gray-900">
          What are you{"\n"}saving for?
        </Text>
        <Text className="text-base text-gray-500 mt-3 font-medium">
          Choose what matters most to you.
        </Text>

        <View className="mt-8">
          <PurposeCard
            icon="briefcase-outline"
            iconBg="#EAF9EF"
            title="For my business"
            subtitle="Get cash regularly to run and grow your business."
            onPress={() =>
              navigation.navigate("HowItWorks", { purpose: "business" })
            }
          />
          <PurposeCard
            icon="flag-outline"
            iconBg="#EAF9EF"
            title="For a goal"
            subtitle="Save towards something important in your life."
            onPress={() =>
              navigation.navigate("HowItWorks", { purpose: "goal" })
            }
          />
        </View>
      </View>

      <View className="px-5 pb-8">
        <View className="flex-row items-center">
          <Ionicons name="checkmark-circle" size={20} color="#07B33B" />
          <Text className="text-sm text-gray-500 ml-2 font-medium">
            Secure. Transparent. Community-powered.
          </Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

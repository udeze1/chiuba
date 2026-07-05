import { View, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";

export function CashbackBanner({ label }: { label: string }) {
  return (
    <View
      className="bg-green-500 rounded-2xl px-5 py-4 flex-row items-center mb-5"
      style={{ shadowColor: "#07B33B", shadowOpacity: 0.3, shadowRadius: 8, shadowOffset: { width: 0, height: 2 }, elevation: 4 }}
    >
      <View className="h-10 w-10 rounded-xl bg-white/20 items-center justify-center mr-4">
        <Ionicons name="gift" size={22} color="#fff" />
      </View>
      <View className="flex-1">
        <Text className="text-white text-lg font-bold">6% Cashback</Text>
        <Text className="text-green-100 text-sm font-medium">{label}</Text>
      </View>
    </View>
  );
}

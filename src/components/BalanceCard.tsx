import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { formatNaira, USER_BALANCE } from "../data/mockData";

type BalanceCardProps = {
  compact?: boolean;
  label?: string;
};

export function BalanceCard({ compact, label = "Total Balance" }: BalanceCardProps) {
  const [hidden, setHidden] = useState(false);

  return (
    <View
      className={`rounded-2xl ${compact ? "bg-white p-5" : "bg-green-500 p-5"}`}
      style={{ shadowColor: "#000", shadowOpacity: 0.06, shadowRadius: 12, shadowOffset: { width: 0, height: 3 }, elevation: 3 }}
    >
      <View className="flex-row items-center justify-between mb-1">
        <Text className={`text-base font-medium ${compact ? "text-gray-400" : "text-green-100"}`}>{label}</Text>
        <TouchableOpacity onPress={() => setHidden(!hidden)} hitSlop={8}>
          <Ionicons
            name={hidden ? "eye-off-outline" : "eye-outline"}
            size={20}
            color={compact ? "#BDBDBD" : "rgba(255,255,255,0.7)"}
          />
        </TouchableOpacity>
      </View>

      <Text className={`font-bold mt-1 ${compact ? "text-3xl text-gray-900" : "text-4xl text-white"}`}>
        {hidden ? "••••••" : formatNaira(USER_BALANCE)}
      </Text>

      {!compact && (
        <View className="flex-row items-center gap-3 mt-5">
          <TouchableOpacity className="flex-1 flex-row items-center justify-center rounded-2xl py-3.5" style={{ backgroundColor: "rgba(255,255,255,0.2)" }}>
            <Ionicons name="add" size={18} color="white" />
            <Text className="text-white text-base font-semibold ml-1.5">Add Money</Text>
          </TouchableOpacity>
          <TouchableOpacity className="flex-1 flex-row items-center justify-center rounded-2xl py-3.5" style={{ backgroundColor: "rgba(255,255,255,0.2)" }}>
            <Ionicons name="arrow-up" size={18} color="white" />
            <Text className="text-white text-base font-semibold ml-1.5">Send</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

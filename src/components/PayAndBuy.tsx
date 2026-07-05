import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";

type Action = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  bg: string;
  iconColor: string;
  screen: keyof RootStackParamList;
};

const payActions: Action[] = [
  { icon: "phone-portrait-outline", label: "Airtime", bg: "#EAF9EF", iconColor: "#07B33B", screen: "Airtime" },
  { icon: "wifi", label: "Data", bg: "#E0F2FE", iconColor: "#0EA5E9", screen: "Data" },
  { icon: "tv-outline", label: "TV", bg: "#FEF3C7", iconColor: "#F59E0B", screen: "Tv" },
  { icon: "flash-outline", label: "Bills", bg: "#FEE2E2", iconColor: "#EF4444", screen: "Bills" },
  { icon: "game-controller-outline", label: "Betting", bg: "#EDE9FE", iconColor: "#7C3AED", screen: "Betting" },
];

export function PayAndBuy() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  return (
    <View
      style={{
        backgroundColor: "#fff",
        borderRadius: 20,
        padding: 20,
        shadowColor: "#000",
        shadowOpacity: 0.07,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
      }}
    >
      <Text style={{ fontSize: 17, fontWeight: "700", color: "#1F2937", marginBottom: 18 }}>
        Pay & Buy
      </Text>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
        {payActions.map((action) => (
          <TouchableOpacity
            key={action.label}
            activeOpacity={0.7}
            onPress={() => navigation.navigate(action.screen as any)}
            style={{ alignItems: "center", flex: 1 }}
          >
            <View
              style={{
                width: 54,
                height: 54,
                borderRadius: 16,
                backgroundColor: "#F5F5F7",
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 10,
              }}
            >
              <Ionicons name={action.icon} size={24} color={action.iconColor} />
            </View>
            <Text style={{ fontSize: 12, fontWeight: "600", color: "#6B7280" }}>
              {action.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

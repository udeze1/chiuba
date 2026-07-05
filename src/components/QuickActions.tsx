import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";

type Action = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sublabel?: string;
  iconColor: string;
  onPress: () => void;
};

export function QuickActions() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();

  const actions: Action[] = [
    {
      icon: "send",
      label: "To CHiUBA",
      iconColor: "#07B33B",
      onPress: () => navigation.navigate("ChiubaTransfer"),
    },
    {
      icon: "business-outline",
      label: "To Bank",
      iconColor: "#F59E0B",
      onPress: () => navigation.navigate("OtherBankTransfer"),
    },
    {
      icon: "people-outline",
      label: "Group Saving",
      sublabel: "Rosca",
      iconColor: "#7C3AED",
      onPress: () => navigation.navigate("SavingPurpose"),
    },
  ];

  return (
    <View
      style={{
        backgroundColor: "#fff",
        borderRadius: 20,
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 24,
        shadowColor: "#000",
        shadowOpacity: 0.07,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
      }}
    >
      <Text style={{ fontSize: 17, fontWeight: "700", color: "#1F2937", marginBottom: 20 }}>
        Quick Actions
      </Text>

      <View style={{ flexDirection: "row" }}>
        {actions.map((action, index) => (
          <TouchableOpacity
            key={action.label}
            activeOpacity={0.7}
            onPress={action.onPress}
            style={{
              flex: 1,
              alignItems: "center",
              borderRightWidth: index < actions.length - 1 ? 1 : 0,
              borderRightColor: "#F3F4F6",
            }}
          >
            <View
              style={{
                width: 60,
                height: 60,
                borderRadius: 18,
                backgroundColor: "#F5F5F7",
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 12,
              }}
            >
              <Ionicons name={action.icon} size={25} color={action.iconColor} />
            </View>
            <Text
              style={{
                fontSize: 12,
                fontWeight: "700",
                color: "#1F2937",
                textAlign: "center",
              }}
            >
              {action.label}
            </Text>
            {action.sublabel ? (
              <Text
                style={{
                  fontSize: 11,
                  fontWeight: "500",
                  color: "#9CA3AF",
                  textAlign: "center",
                  marginTop: 2,
                }}
              >
                ({action.sublabel})
              </Text>
            ) : null}
          </TouchableOpacity>
        ))}
      </View>
    </View>
  );
}

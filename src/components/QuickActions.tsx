import { View, Text, TouchableOpacity } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useNavigation } from "@react-navigation/native";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import type { RootStackParamList } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";

type Action = {
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  sublabel?: string;
  iconColor: string;
  onPress: () => void;
};

export function QuickActions() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { tokens } = useTheme();

  const actions: Action[] = [
    {
      icon: "send",
      label: "To Chiuba",
      iconColor: tokens.primary,
      onPress: () => navigation.navigate("ChiubaTransfer", {}),
    },
    {
      icon: "business-outline",
      label: "To Bank",
      iconColor: "#F59E0B",
      onPress: () => navigation.navigate("OtherBankTransfer", {}),
    },
    {
      icon: "people-outline",
      label: "Group Savings",
      sublabel: "Rosca",
      iconColor: "#7C3AED",
      onPress: () => navigation.navigate("SavingPurpose"),
    },
  ];

  return (
    <View
      style={{
        backgroundColor: tokens.surface,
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
      <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 20 }]}>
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
              borderRightColor: tokens.border,
            }}
          >
            <View
              style={{
                width: 60,
                height: 60,
                borderRadius: 18,
                backgroundColor: tokens.background,
                alignItems: "center",
                justifyContent: "center",
                marginBottom: 12,
              }}
            >
              <Ionicons name={action.icon} size={25} color={action.iconColor} />
            </View>
            <Text
              style={[typography.smallLabel, { fontSize: 12, color: tokens.textPrimary, textAlign: "center" }]}
            >
              {action.label}
            </Text>
            {action.sublabel ? (
              <Text
                style={[typography.caption, { fontSize: 11, color: tokens.textSecondary, textAlign: "center", marginTop: 2 }]}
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

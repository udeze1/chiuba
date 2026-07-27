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
  bg: string;
  iconColor: string;
  screen: keyof RootStackParamList;
};

// Each bill category keeps its own fixed, recognizable color (a legend, not
// a theme accent) — consistent with how category icons are handled
// elsewhere (QuickActions, HomeScreen).
const payActions: Action[] = [
  { icon: "phone-portrait-outline", label: "Airtime", bg: "#EAF9EF", iconColor: "#07B33B", screen: "Airtime" },
  { icon: "wifi", label: "Data", bg: "#E0F2FE", iconColor: "#0EA5E9", screen: "Data" },
  { icon: "flash", label: "Electricity", bg: "#FFE4CC", iconColor: "#EA580C", screen: "Electricity" },
  { icon: "tv-outline", label: "TV", bg: "#FEF3C7", iconColor: "#F59E0B", screen: "Tv" },
  { icon: "receipt-outline", label: "Bills", bg: "#FEE2E2", iconColor: "#EF4444", screen: "Bills" },
  { icon: "game-controller-outline", label: "Betting", bg: "#EDE9FE", iconColor: "#7C3AED", screen: "Betting" },
];

function PayAndBuyRow({ actions }: { actions: Action[] }) {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { tokens } = useTheme();

  return (
    <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
      {actions.map((action) => (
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
              backgroundColor: tokens.background,
              alignItems: "center",
              justifyContent: "center",
              marginBottom: 10,
            }}
          >
            <Ionicons name={action.icon} size={24} color={action.iconColor} />
          </View>
          <Text style={[typography.smallLabel, { fontSize: 12, color: tokens.textSecondary }]}>
            {action.label}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

export function PayAndBuy() {
  const { tokens } = useTheme();
  const firstRow = payActions.slice(0, 3);
  const secondRow = payActions.slice(3, 6);

  return (
    <View
      style={{
        backgroundColor: tokens.surface,
        borderRadius: 20,
        padding: 20,
        shadowColor: "#000",
        shadowOpacity: 0.07,
        shadowRadius: 16,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
      }}
    >
      <Text style={[typography.sectionTitle, { color: tokens.textPrimary, marginBottom: 18 }]}>
        Pay & Buy
      </Text>
      <PayAndBuyRow actions={firstRow} />
      <View style={{ height: 18 }} />
      <PayAndBuyRow actions={secondRow} />
    </View>
  );
}

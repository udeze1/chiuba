import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

const BENEFITS = [
  "You join a group of trusted people",
  "Everyone contributes the same amount weekly",
  "Each week, one person gets the full pot",
  "It's automatic – no chasing, no stress",
];

function ContributionDiagram({ tokens }: { tokens: ThemeTokens }) {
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
        <View className="h-48 w-48 rounded-full items-center justify-center" style={{ borderWidth: 2, borderStyle: "dashed", borderColor: tokens.border }}>
          <View className="h-28 w-28 rounded-full items-center justify-center" style={{ backgroundColor: tokens.card }}>
            <Text style={[typography.caption, { textAlign: "center", color: tokens.textSecondary }]}>
              Everyone contributes{"\n"}the same amount{"\n"}weekly
            </Text>
          </View>
        </View>

        {positions.map((pos, i) => (
          <View
            key={i}
            className="absolute h-10 w-10 rounded-full items-center justify-center"
            style={{
              backgroundColor: tokens.primary,
              borderWidth: 2,
              borderColor: tokens.background,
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
            <Text style={[typography.smallLabel, { fontSize: 12, color: tokens.onPrimary }]}>{initials[i]}</Text>
          </View>
        ))}
      </View>

      <View className="flex-row items-center mt-2">
        <View className="items-center mx-6">
          <Text style={[typography.secondaryBody, { textAlign: "center", lineHeight: 20, color: tokens.textSecondary }]}>
            One person gets the full pot{"\n"}every week
          </Text>
        </View>
      </View>

      <View className="flex-row mt-3">
        <Text style={[typography.label, { textAlign: "center", color: tokens.primaryDark }]}>
          Everyone gets a turn
        </Text>
      </View>
    </View>
  );
}

export function HowItWorksScreen({
  navigation,
}: RootStackScreenProps<"HowItWorks">) {
  const { tokens } = useTheme();

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="px-5 pt-4 pb-4" style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}>
        <TouchableOpacity
          onPress={() => navigation.goBack()}
          className="flex-row items-center"
        >
          <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
          <Text style={[typography.screenTitle, { marginLeft: 16, color: tokens.textPrimary }]}>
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
          <Text style={[typography.display, { fontSize: 36, lineHeight: 40, color: tokens.primary }]}>
            Esusu without{"\n"}the wahala
          </Text>
          <Text style={[typography.body, { marginTop: 12, color: tokens.textSecondary }]}>
            Simple. Transparent. Trusted.
          </Text>
        </View>

        <ContributionDiagram tokens={tokens} />

        <View
          className="mx-5 rounded-2xl p-5"
          style={{
            backgroundColor: tokens.surface,
            shadowColor: "#000",
            shadowOpacity: 0.06,
            shadowRadius: 12,
            shadowOffset: { width: 0, height: 3 },
            elevation: 3,
          }}
        >
          <Text style={[typography.sectionTitle, { marginBottom: 16, color: tokens.textPrimary }]}>How it works</Text>
          {BENEFITS.map((benefit, i) => (
            <View key={i} className="flex-row items-start mb-4">
              <View className="h-8 w-8 rounded-full items-center justify-center mr-3" style={{ backgroundColor: tokens.card, marginTop: 1 }}>
                <Ionicons
                  name="checkmark-circle"
                  size={22}
                  color={tokens.primary}
                />
              </View>
              <Text style={[typography.body, { flex: 1, lineHeight: 24, color: tokens.textPrimary, marginTop: 3 }]}>
                {benefit}
              </Text>
            </View>
          ))}
        </View>
      </ScrollView>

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
          onPress={() => navigation.navigate("AvailableGroups")}
          activeOpacity={0.8}
        >
          <Text style={[typography.button, { fontSize: 18, color: tokens.onPrimary }]}>
            Find a Group
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="rounded-full py-5 items-center"
          style={{ borderWidth: 2, borderColor: tokens.primary }}
          onPress={() => navigation.navigate("CreateGroup")}
          activeOpacity={0.8}
        >
          <Text style={[typography.button, { fontSize: 18, color: tokens.primary }]}>
            Create Your Own Group
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

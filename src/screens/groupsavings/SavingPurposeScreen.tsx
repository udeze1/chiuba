import { View, Text, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function PurposeCard({
  icon,
  title,
  subtitle,
  onPress,
  tokens,
}: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  subtitle: string;
  onPress: () => void;
  tokens: ThemeTokens;
}) {
  return (
    <TouchableOpacity
      className="flex-row items-center rounded-2xl p-5 mb-4"
      style={{
        backgroundColor: tokens.surface,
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
        className="h-14 w-14 rounded-2xl items-center justify-center mr-4"
        style={{ backgroundColor: tokens.card }}
      >
        <Ionicons name={icon} size={28} color={tokens.primary} />
      </View>
      <View className="flex-1">
        <Text style={[typography.screenTitle, { color: tokens.textPrimary }]}>{title}</Text>
        <Text style={[typography.body, { marginTop: 4, lineHeight: 20, color: tokens.textSecondary }]}>
          {subtitle}
        </Text>
      </View>
      <Ionicons name="chevron-forward" size={22} color={tokens.textSecondary} />
    </TouchableOpacity>
  );
}

export function SavingPurposeScreen({
  navigation,
}: RootStackScreenProps<"SavingPurpose">) {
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

      <View className="flex-1 px-5 pt-8">
        <Text style={[typography.display, { fontSize: 30, lineHeight: 36, color: tokens.textPrimary }]}>
          What are you{"\n"}
          <Text style={{ color: tokens.primary }}>saving</Text> for?
        </Text>
        <Text style={[typography.body, { marginTop: 12, color: tokens.textSecondary }]}>
          Choose what matters most to you.
        </Text>

        <View className="mt-8">
          <PurposeCard
            icon="briefcase-outline"
            title="For my business"
            subtitle="Get cash regularly to run and grow your business."
            onPress={() =>
              navigation.navigate("HowItWorks", { purpose: "business" })
            }
            tokens={tokens}
          />
          <PurposeCard
            icon="flag-outline"
            title="For a goal"
            subtitle="Save towards something important in your life."
            onPress={() =>
              navigation.navigate("HowItWorks", { purpose: "goal" })
            }
            tokens={tokens}
          />
        </View>
      </View>

      <View className="px-5 pb-8">
        <View className="flex-row items-center">
          <Ionicons name="checkmark-circle" size={20} color={tokens.primary} />
          <Text style={[typography.secondaryBody, { marginLeft: 8, color: tokens.textSecondary }]}>
            Secure. Transparent. Community-powered.
          </Text>
        </View>
      </View>
    </SafeAreaView>
  );
}

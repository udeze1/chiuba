import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { useAppearance } from "../../theme/AppearanceProvider";
import { APPEARANCE_LABELS, type AppearanceMode } from "../../theme/tokens";
import { typography } from "../../theme/typography";

const APPEARANCE_ORDER: AppearanceMode[] = ["light", "dark", "system"];

const APPEARANCE_ICON: Record<AppearanceMode, keyof typeof Ionicons.glyphMap> = {
  light: "sunny-outline",
  dark: "moon-outline",
  system: "phone-portrait-outline",
};

const APPEARANCE_SUBTITLE: Record<AppearanceMode, string> = {
  light: "Always use the light UI",
  dark: "Always use the dark UI",
  system: "Match your device setting",
};

function AppearanceOption({ mode, selected, onPress }: { mode: AppearanceMode; selected: boolean; onPress: () => void }) {
  const { tokens } = useTheme();

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={onPress}
      className="flex-row items-center rounded-2xl p-4 mb-3"
      style={{
        backgroundColor: selected ? tokens.card : tokens.surface,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? tokens.primary : tokens.border,
      }}
    >
      <View
        className="h-11 w-11 rounded-full items-center justify-center mr-3"
        style={{ backgroundColor: selected ? tokens.primaryLight : tokens.background }}
      >
        <Ionicons name={APPEARANCE_ICON[mode]} size={20} color={selected ? tokens.primary : tokens.textSecondary} />
      </View>
      <View className="flex-1">
        <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
          {APPEARANCE_LABELS[mode]}
        </Text>
        <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]}>
          {APPEARANCE_SUBTITLE[mode]}
        </Text>
      </View>
      {selected && <Ionicons name="checkmark-circle" size={22} color={tokens.primary} />}
    </TouchableOpacity>
  );
}

export function AppearanceScreen({ navigation }: RootStackScreenProps<"AppearanceSettings">) {
  const { tokens } = useTheme();
  const { mode, resolvedAppearance, setMode } = useAppearance();

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>
            Appearance
          </Text>
        </View>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <View className="px-5">
          <Text style={[typography.secondaryBody, { marginBottom: 20, color: tokens.textSecondary }]}>
            Choose how CHiUBA looks. This changes backgrounds, cards, and text across the whole app — it's separate from your accent color.
          </Text>

          {APPEARANCE_ORDER.map((m) => (
            <AppearanceOption key={m} mode={m} selected={mode === m} onPress={() => setMode(m)} />
          ))}

          {mode === "system" && (
            <Text style={[typography.caption, { marginTop: 4, color: tokens.textSecondary }]}>
              Your device is currently set to {resolvedAppearance === "dark" ? "Dark" : "Light"}.
            </Text>
          )}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

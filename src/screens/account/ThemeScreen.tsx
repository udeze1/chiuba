import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { useAppearance } from "../../theme/AppearanceProvider";
import { resolveTokens, THEME_LABELS, type ThemeName } from "../../theme/tokens";
import { typography } from "../../theme/typography";

const THEME_ORDER: ThemeName[] = ["green", "gold", "black", "white"];

function ThemeSwatch({ name, selected, onPress }: { name: ThemeName; selected: boolean; onPress: () => void }) {
  const { tokens } = useTheme();
  const { resolvedAppearance } = useAppearance();
  // Preview each swatch as it will actually look in the user's current
  // appearance — a theme's dark-mode accent can differ a lot from its
  // light-mode one (see tokens.ts), so this must track appearance too.
  const swatchTokens = resolveTokens(name, resolvedAppearance);

  return (
    <TouchableOpacity
      activeOpacity={0.8}
      onPress={onPress}
      className="w-[47%] rounded-2xl p-4 mb-4"
      style={{
        backgroundColor: selected ? tokens.card : tokens.surface,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? tokens.primary : tokens.border,
      }}
    >
      <View
        className="h-14 w-14 rounded-full items-center justify-center mb-3"
        style={{
          backgroundColor: swatchTokens.primary,
          borderWidth: name === "white" ? 1 : 0,
          borderColor: tokens.border,
        }}
      >
        {selected && (
          <Ionicons name="checkmark" size={22} color={swatchTokens.onPrimary} />
        )}
      </View>
      <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
        {THEME_LABELS[name]}
      </Text>
    </TouchableOpacity>
  );
}

export function ThemeScreen({ navigation }: RootStackScreenProps<"ThemeSettings">) {
  const { themeName, tokens, setTheme } = useTheme();

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-row items-center px-5 pt-2 pb-3">
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <View className="flex-1 items-center mr-6">
          <Text style={[typography.screenTitle, { color: tokens.primaryDark }]}>
            Theme
          </Text>
        </View>
      </View>

      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <View className="px-5">
          <Text style={[typography.secondaryBody, { marginBottom: 20, color: tokens.textSecondary }]}>
            Choose an accent color. It updates buttons, active icons, badges, and cards across the whole app instantly — separate from your Appearance (Light/Dark) setting.
          </Text>

          <View className="flex-row flex-wrap justify-between">
            {THEME_ORDER.map((name) => (
              <ThemeSwatch key={name} name={name} selected={themeName === name} onPress={() => setTheme(name)} />
            ))}
          </View>
        </View>

        <View className="mx-5 my-5" style={{ height: 1, backgroundColor: tokens.border }} />

        {/* Live preview — reflects the currently selected theme immediately */}
        <View className="px-5">
          <Text style={[typography.cardTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
            Preview
          </Text>

          <View
            className="rounded-2xl p-4 mb-4"
            style={{ backgroundColor: tokens.card, borderWidth: 1, borderColor: tokens.border }}
          >
            <View className="flex-row items-center justify-between mb-1">
              <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.primaryDark }]}>
                Group contribution due
              </Text>
              <Ionicons name="people" size={18} color={tokens.primary} />
            </View>
            <Text style={[typography.caption, { color: tokens.textSecondary }]}>
              This is how a highlighted card looks in this theme.
            </Text>
          </View>

          <TouchableOpacity
            activeOpacity={0.8}
            className="rounded-full py-4 items-center"
            style={{ backgroundColor: tokens.primary }}
          >
            <Text style={[typography.button, { color: tokens.onPrimary }]}>
              Primary Button
            </Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

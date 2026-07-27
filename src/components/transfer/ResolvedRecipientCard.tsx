import { Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing, radius } from "../../theme/spacing";
import { FadeIn } from "./FadeIn";

type Props = {
  initials: string;
  name: string;
  subtitle: string;
};

// The compact "confirmed recipient" card — not tappable, sits below the
// (still-editable) input once a recipient/account resolves.
export function ResolvedRecipientCard({ initials, name, subtitle }: Props) {
  const { tokens } = useTheme();

  return (
    <FadeIn>
      <View
        style={{
          backgroundColor: tokens.surface,
          borderRadius: radius.md,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.base,
          borderWidth: 1,
          borderColor: `${tokens.textSecondary}33`,
          flexDirection: "row",
          alignItems: "center",
        }}
      >
        <View
          style={{
            height: 40,
            width: 40,
            borderRadius: 20,
            backgroundColor: tokens.primary,
            alignItems: "center",
            justifyContent: "center",
            marginRight: spacing.md,
          }}
        >
          <Text style={[typography.cardTitle, { fontSize: 14, color: tokens.onPrimary }]}>{initials}</Text>
        </View>
        <View style={{ flex: 1 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.primaryDark, flexShrink: 1 }]} numberOfLines={1}>
              {name}
            </Text>
            <Ionicons name="checkmark-circle" size={16} color={tokens.primary} style={{ marginLeft: 5 }} />
          </View>
          <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]} numberOfLines={1}>
            {subtitle}
          </Text>
        </View>
      </View>
    </FadeIn>
  );
}

import { Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing } from "../../theme/spacing";

type Props = {
  initials: string;
  label: string;
  onPress: () => void;
};

// One entry in the horizontal "recent recipients" strip — sits inside a
// card (not floating on the page). Sized and shadowed like an Apple
// Wallet/iMessage contact bubble rather than a plain flat circle.
export function RecentRecipientChip({ initials, label, onPress }: Props) {
  const { tokens } = useTheme();

  return (
    <TouchableOpacity onPress={onPress} activeOpacity={0.7} style={{ alignItems: "center", width: 68, marginRight: spacing.md }}>
      <View
        style={{
          height: 56,
          width: 56,
          borderRadius: 28,
          backgroundColor: tokens.card,
          alignItems: "center",
          justifyContent: "center",
          marginBottom: spacing.xs,
          shadowColor: "#000",
          shadowOpacity: 0.08,
          shadowRadius: 4,
          shadowOffset: { width: 0, height: 2 },
          elevation: 2,
        }}
      >
        <Text style={[typography.cardTitle, { fontSize: 16, color: tokens.primary }]}>{initials}</Text>
      </View>
      <Text style={[typography.caption, { fontSize: 12, color: tokens.textPrimary, textAlign: "center" }]} numberOfLines={1}>
        {label}
      </Text>
    </TouchableOpacity>
  );
}

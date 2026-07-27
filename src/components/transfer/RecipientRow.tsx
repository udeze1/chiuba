import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing } from "../../theme/spacing";

type Props = {
  initials: string;
  name: string;
  subtitle: string;
  onPress: () => void;
  isLast?: boolean;
  avatarSize?: number;
  /**
   * Shows a clock icon instead of initials, and a chevron-down instead of
   * chevron-forward — the compact "single most recent recipient" preview
   * row (Transfer screens' "Recent" section) reads as history/reuse rather
   * than a new-recipient row. Defaults to false so every existing call site
   * (the live-suggestion dropdown, the full Recent Recipients list, the
   * Recipients "see all" screen) renders exactly as before.
   */
  variant?: "identity" | "recent";
  /**
   * When set, the trailing chevron becomes its own tap target (expanded ?
   * "chevron-up" : "chevron-down") that calls this instead of `onPress` —
   * used only by the first row of the Transfer screens' "Recent" section,
   * so tapping the chevron expands/collapses the rest of the real recent-
   * recipient list in place, while tapping the rest of the row still
   * selects that recipient exactly as before. Ignored for plain rows
   * (the live-suggestion dropdown, the Recipients "see all" screen).
   */
  expanded?: boolean;
  onToggleExpand?: () => void;
};

// A single tappable recipient row — used for the live-suggestion dropdown
// (smaller avatar) and the bank-transfer "Recent Recipients" list (larger
// avatar, matching the original design's visual weight since bank rows
// carry more identifying info — account number + bank name).
export function RecipientRow({ initials, name, subtitle, onPress, isLast, avatarSize = 36, variant = "identity", expanded, onToggleExpand }: Props) {
  const { tokens } = useTheme();
  // The "recent recipients" call sites pass a larger avatar (>=44) — give
  // that variant extra breathing room and a bigger touch target too, while
  // the compact live-suggestion dropdown (default 36) stays tight.
  const isLarge = avatarSize >= 44;
  const isRecent = variant === "recent";

  return (
    <TouchableOpacity
      onPress={onPress}
      activeOpacity={0.7}
      style={{
        flexDirection: "row",
        alignItems: "center",
        paddingHorizontal: spacing.lg,
        paddingVertical: isLarge ? spacing.lg : spacing.md,
        borderBottomWidth: isLast ? 0 : StyleSheet.hairlineWidth,
        borderBottomColor: `${tokens.textSecondary}33`,
      }}
    >
      <View
        style={{
          height: avatarSize,
          width: avatarSize,
          borderRadius: avatarSize / 2,
          backgroundColor: tokens.card,
          alignItems: "center",
          justifyContent: "center",
          marginRight: isLarge ? spacing.base : spacing.md,
        }}
      >
        {isRecent ? (
          <Ionicons name="time-outline" size={avatarSize * 0.5} color={tokens.primary} />
        ) : (
          <Text style={[typography.cardTitle, { fontSize: isLarge ? 15 : 12, color: tokens.primary }]}>{initials}</Text>
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={[typography.cardTitle, { fontSize: isLarge ? 15 : 14, color: tokens.textPrimary }]} numberOfLines={1}>
          {name}
        </Text>
        <Text style={[typography.caption, { marginTop: 2, color: tokens.textSecondary }]} numberOfLines={1}>
          {subtitle}
        </Text>
      </View>
      {onToggleExpand ? (
        <TouchableOpacity onPress={onToggleExpand} hitSlop={10} style={{ padding: 4 }}>
          <Ionicons name={expanded ? "chevron-up" : "chevron-down"} size={16} color={tokens.textSecondary} />
        </TouchableOpacity>
      ) : (
        <Ionicons name={isRecent ? "chevron-down" : "chevron-forward"} size={15} color={isRecent ? tokens.textSecondary : tokens.primary} />
      )}
    </TouchableOpacity>
  );
}

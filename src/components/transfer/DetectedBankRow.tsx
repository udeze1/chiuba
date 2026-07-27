import { Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing, radius } from "../../theme/spacing";
import { FadeIn } from "./FadeIn";

type Props = {
  selectedBank: { code: string; name: string } | null;
  accountNumberLength: number;
  onPressChange: () => void;
  /**
   * Shows a neutral "Enter bank ⌄" trigger row even before anything has
   * been typed, instead of rendering nothing — matches the Transfer
   * redesign's layout, where the bank picker is its own always-visible
   * field rather than something that only appears once the account number
   * is partway typed. Defaults to false so OtherBankTransferScreen's
   * existing "only show once accountNumberLength >= 3" behavior is
   * unaffected unless a call site opts in.
   */
  alwaysVisible?: boolean;
};

// Inline bank-detection feedback shown directly under (or, with
// alwaysVisible, above) the account-number field — replaces the old
// "Choose Bank" card that used to gate the whole flow. Never auto-opens
// BankPickerModal; only responds to an explicit tap, so it never steals
// focus from the field the user is actively typing in.
export function DetectedBankRow({ selectedBank, accountNumberLength, onPressChange, alwaysVisible }: Props) {
  const { tokens } = useTheme();

  if (selectedBank) {
    return (
      <FadeIn>
        <TouchableOpacity
          onPress={onPressChange}
          activeOpacity={0.7}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: tokens.surface,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: `${tokens.textSecondary}33`,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.base,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 1 }}>
            <Ionicons name="checkmark-circle" size={16} color={tokens.primary} />
            <Text
              style={[typography.cardTitle, { fontSize: 16, fontWeight: "500", marginLeft: spacing.xs, color: tokens.textPrimary, flexShrink: 1 }]}
              numberOfLines={1}
            >
              {selectedBank.name}
            </Text>
          </View>
          <Text style={[typography.label, { color: tokens.primary }]}>Change</Text>
        </TouchableOpacity>
      </FadeIn>
    );
  }

  if (accountNumberLength >= 3) {
    return (
      <FadeIn>
        <TouchableOpacity
          onPress={onPressChange}
          activeOpacity={0.7}
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            backgroundColor: tokens.surface,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: `${tokens.warning}66`,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.base,
          }}
        >
          <Text style={[typography.secondaryBody, { fontSize: 14, color: tokens.warning }]}>
            Bank not detected
          </Text>
          <Text style={[typography.label, { color: tokens.warning }]}>Select manually</Text>
        </TouchableOpacity>
      </FadeIn>
    );
  }

  if (alwaysVisible) {
    return (
      <TouchableOpacity
        onPress={onPressChange}
        activeOpacity={0.7}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          backgroundColor: tokens.surface,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: `${tokens.textSecondary}33`,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.base,
        }}
      >
        <Text style={[typography.cardTitle, { fontSize: 16, fontWeight: "500", color: tokens.textSecondary }]}>
          Enter bank
        </Text>
        <Ionicons name="chevron-down" size={18} color={tokens.textSecondary} />
      </TouchableOpacity>
    );
  }

  return null;
}

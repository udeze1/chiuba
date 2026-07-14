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
};

// Inline bank-detection feedback shown directly under the account-number
// field — replaces the old "Choose Bank" card that used to gate the whole
// flow. Never auto-opens BankPickerModal; only responds to an explicit tap,
// so it never steals focus from the field the user is actively typing in.
export function DetectedBankRow({ selectedBank, accountNumberLength, onPressChange }: Props) {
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
            backgroundColor: tokens.card,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: tokens.border,
            paddingHorizontal: spacing.base,
            paddingVertical: spacing.md,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", flexShrink: 1 }}>
            <Ionicons name="checkmark-circle" size={16} color={tokens.primary} />
            <Text
              style={[typography.cardTitle, { fontSize: 14, marginLeft: spacing.xs, color: tokens.primaryDark, flexShrink: 1 }]}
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
            backgroundColor: `${tokens.warning}1A`,
            borderRadius: radius.md,
            borderWidth: 1,
            borderColor: `${tokens.warning}4D`,
            paddingHorizontal: spacing.base,
            paddingVertical: spacing.md,
          }}
        >
          <Text style={[typography.secondaryBody, { fontSize: 13, color: tokens.warning }]}>
            Bank not detected
          </Text>
          <Text style={[typography.label, { color: tokens.warning }]}>Select manually</Text>
        </TouchableOpacity>
      </FadeIn>
    );
  }

  return null;
}

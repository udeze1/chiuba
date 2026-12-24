import type { RefObject } from "react";
import { Text, TextInput, View, type LayoutChangeEvent, type TextInputInstance } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { FormCard } from "./FormCard";

type Props = {
  value: string;
  onChangeText: (text: string) => void;
  currencySymbol?: string;
  inputRef: RefObject<TextInputInstance | null>;
  onFocus: () => void;
  onSubmitEditing?: () => void;
  onLayout?: (e: LayoutChangeEvent) => void;
};

// The amount field — per the approved Transfer screen mockups this no
// longer stands out as an oversized "hero" field; it reads at the same
// visual weight as every other field on the screen (account number,
// narration), with just the static currency symbol ahead of it. No
// separate "Amount" caption above — the field's own placeholder ("Amount")
// serves that role, matching the mockups exactly.
export function AmountInputCard({
  value,
  onChangeText,
  currencySymbol = "₦",
  inputRef,
  onFocus,
  onSubmitEditing,
  onLayout,
}: Props) {
  const { tokens } = useTheme();

  return (
    <FormCard onLayout={onLayout}>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={[typography.cardTitle, { fontSize: 16, fontWeight: "500", color: tokens.textSecondary, marginRight: 6 }]}>
          {currencySymbol}
        </Text>
        <TextInput
          ref={inputRef}
          accessibilityLabel="Amount"
          style={[typography.cardTitle, { flex: 1, fontSize: 16, fontWeight: "500", lineHeight: 20, color: tokens.textPrimary, padding: 0 }]}
          placeholder="Amount"
          placeholderTextColor={`${tokens.textSecondary}CC`}
          value={value}
          onChangeText={onChangeText}
          keyboardType="numeric"
          returnKeyType={onSubmitEditing ? "next" : "done"}
          onFocus={onFocus}
          onSubmitEditing={onSubmitEditing}
        />
      </View>
    </FormCard>
  );
}

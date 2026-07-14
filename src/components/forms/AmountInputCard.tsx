import type { RefObject } from "react";
import { Text, TextInput, View, type LayoutChangeEvent } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { FormCard } from "./FormCard";

type Props = {
  value: string;
  onChangeText: (text: string) => void;
  currencySymbol?: string;
  inputRef: RefObject<TextInput | null>;
  onFocus: () => void;
  onSubmitEditing?: () => void;
  onLayout?: (e: LayoutChangeEvent) => void;
};

// The hero amount field — the one input allowed to stay visually dominant
// (typography.display) while everything around it gets slimmer.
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
      <Text style={[typography.label, { fontSize: 12, fontWeight: "500", color: tokens.textSecondary, marginBottom: 3 }]}>
        Amount
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <Text style={[typography.display, { fontSize: 20, lineHeight: 25, color: tokens.textSecondary, marginRight: 4 }]}>
          {currencySymbol}
        </Text>
        <TextInput
          ref={inputRef}
          style={[typography.display, { flex: 1, fontSize: 28, lineHeight: 33, color: tokens.textPrimary, padding: 0 }]}
          placeholder="0.00"
          placeholderTextColor={`${tokens.textSecondary}80`}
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

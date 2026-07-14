import type { RefObject } from "react";
import {
  Text,
  TextInput,
  View,
  type KeyboardTypeOptions,
  type LayoutChangeEvent,
  type ReturnKeyTypeOptions,
} from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing } from "../../theme/spacing";
import { FormCard } from "./FormCard";

type Props = {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  placeholder?: string;
  keyboardType?: KeyboardTypeOptions;
  maxLength?: number;
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
  helperText?: string;
  inputRef?: RefObject<TextInput | null>;
  onFocus?: () => void;
  onSubmitEditing?: () => void;
  returnKeyType?: ReturnKeyTypeOptions;
  onLayout?: (e: LayoutChangeEvent) => void;
};

// The generic slim "label + single-line input" card — reused for the
// CHiUBA recipient field, the bank account-number field, and the narration
// field. helperText (a digit/char counter) renders inline to the right of
// the input rather than on its own line, keeping every field the same
// height regardless of whether it has a counter.
export function LabeledInputCard({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  maxLength,
  autoCapitalize,
  helperText,
  inputRef,
  onFocus,
  onSubmitEditing,
  returnKeyType,
  onLayout,
}: Props) {
  const { tokens } = useTheme();

  return (
    <FormCard onLayout={onLayout}>
      <Text style={[typography.label, { fontSize: 12, fontWeight: "500", color: tokens.textSecondary, marginBottom: 3 }]}>
        {label}
      </Text>
      <View style={{ flexDirection: "row", alignItems: "center" }}>
        <TextInput
          ref={inputRef}
          style={[typography.cardTitle, { fontSize: 15, lineHeight: 19, flex: 1, color: tokens.textPrimary, padding: 0 }]}
          placeholder={placeholder}
          placeholderTextColor={`${tokens.textSecondary}80`}
          value={value}
          onChangeText={onChangeText}
          keyboardType={keyboardType}
          maxLength={maxLength}
          autoCapitalize={autoCapitalize}
          returnKeyType={returnKeyType}
          onFocus={onFocus}
          onSubmitEditing={onSubmitEditing}
        />
        {helperText ? (
          <Text style={[typography.caption, { marginLeft: spacing.sm, color: tokens.textSecondary }]}>
            {helperText}
          </Text>
        ) : null}
      </View>
    </FormCard>
  );
}

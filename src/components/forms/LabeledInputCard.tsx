import type { RefObject } from "react";
import {
  TextInput,
  type KeyboardTypeOptions,
  type LayoutChangeEvent,
  type ReturnKeyTypeOptions,
  type TextInputInstance,
} from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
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
  inputRef?: RefObject<TextInputInstance | null>;
  onFocus?: () => void;
  onSubmitEditing?: () => void;
  returnKeyType?: ReturnKeyTypeOptions;
  onLayout?: (e: LayoutChangeEvent) => void;
};

// The generic single-line input card — reused for the CHiUBA recipient
// field, the bank account-number field, and the narration field. Per the
// approved Transfer screen mockups, the field carries no separate floating
// label above it — the placeholder text itself (e.g. "Enter 10-digit
// account no.") reads as the field's identity, exactly as pictured.
// `label` is kept as the input's accessibilityLabel only, so screen
// readers still get the same identification the old visible caption gave.
// helperText (a digit/char counter) is likewise no longer shown, matching
// the mockups — the underlying maxLength truncation callers already do is
// untouched, only the visible counter is gone.
export function LabeledInputCard({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  maxLength,
  autoCapitalize,
  inputRef,
  onFocus,
  onSubmitEditing,
  returnKeyType,
  onLayout,
}: Props) {
  const { tokens } = useTheme();

  return (
    <FormCard onLayout={onLayout}>
      <TextInput
        ref={inputRef}
        accessibilityLabel={label}
        style={[typography.cardTitle, { fontSize: 16, fontWeight: "500", lineHeight: 20, color: tokens.textPrimary, padding: 0 }]}
        placeholder={placeholder}
        placeholderTextColor={`${tokens.textSecondary}CC`}
        value={value}
        onChangeText={onChangeText}
        keyboardType={keyboardType}
        maxLength={maxLength}
        autoCapitalize={autoCapitalize}
        returnKeyType={returnKeyType}
        onFocus={onFocus}
        onSubmitEditing={onSubmitEditing}
      />
    </FormCard>
  );
}

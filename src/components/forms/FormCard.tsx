import type { ReactNode } from "react";
import { View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { radius, spacing } from "../../theme/spacing";

type Props = {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  onLayout?: (e: LayoutChangeEvent) => void;
};

// The generic slim card container every form field composes on — the base
// unit of the app-wide compact form system (src/theme/spacing.ts tokens),
// replacing the ad hoc "backgroundColor/borderRadius/padding/borderWidth"
// object that used to be copy-pasted into every input's wrapping View.
// Styled to match the approved Transfer screen mockups (its only consumers,
// LabeledInputCard/AmountInputCard, are themselves only used by the two
// transfer screens) — a plain white field with a light neutral border,
// rather than CHiUBA's green-tinted card treatment, per the mockups.
export function FormCard({ children, style, onLayout }: Props) {
  const { tokens } = useTheme();

  return (
    <View
      onLayout={onLayout}
      style={[
        {
          backgroundColor: tokens.surface,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: `${tokens.textSecondary}33`,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.base,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

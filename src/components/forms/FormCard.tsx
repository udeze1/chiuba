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
export function FormCard({ children, style, onLayout }: Props) {
  const { tokens } = useTheme();

  return (
    <View
      onLayout={onLayout}
      style={[
        {
          backgroundColor: tokens.card,
          borderRadius: radius.md,
          borderWidth: 1,
          borderColor: tokens.border,
          paddingHorizontal: spacing.base,
          paddingVertical: spacing.md - 2,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}

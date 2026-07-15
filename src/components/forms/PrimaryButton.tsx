import { useEffect, useRef } from "react";
import { Animated, Text, TouchableOpacity } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { radius, spacing, glowShadow } from "../../theme/spacing";

type Props = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  variant?: "filled" | "outline";
  size?: "compact" | "full";
};

// The one reusable primary-action button for the whole app — built to
// eventually replace the hand-rolled TouchableOpacity CTAs on every other
// screen (Get Started, Confirm, Pay, Continue...), starting with the
// transfer screens' "Review Transfer". "compact" hugs its content and
// centers itself rather than stretching edge-to-edge.
export function PrimaryButton({ label, onPress, disabled, variant = "filled", size = "full" }: Props) {
  const { tokens } = useTheme();
  const isOutline = variant === "outline";

  // Fades between the disabled/enabled look instead of snapping, so
  // "Review Transfer" going live as the form completes reads as a state
  // change rather than a flicker.
  const enabledness = useRef(new Animated.Value(disabled ? 0 : 1)).current;
  useEffect(() => {
    Animated.timing(enabledness, { toValue: disabled ? 0 : 1, duration: 220, useNativeDriver: true }).start();
  }, [disabled, enabledness]);

  return (
    <TouchableOpacity onPress={onPress} disabled={disabled} activeOpacity={0.8}>
      <Animated.View
        style={[
          {
            borderRadius: radius.full,
            paddingVertical: spacing.base,
            alignItems: "center",
            justifyContent: "center",
            backgroundColor: isOutline ? "transparent" : disabled ? tokens.disabled : tokens.primary,
            borderWidth: isOutline ? 2 : 0,
            borderColor: isOutline ? (disabled ? tokens.disabled : tokens.primary) : undefined,
            opacity: isOutline ? 1 : Animated.add(0.75, Animated.multiply(enabledness, 0.25)),
          },
          size === "compact"
            ? { alignSelf: "center", paddingHorizontal: spacing.xxxl }
            : { width: "100%" },
          !isOutline && !disabled ? glowShadow(tokens.primary) : undefined,
        ]}
      >
        <Text
          style={[
            typography.button,
            {
              color: isOutline ? (disabled ? tokens.textSecondary : tokens.primary) : disabled ? tokens.textSecondary : tokens.onPrimary,
              textAlign: "center",
            },
          ]}
        >
          {label}
        </Text>
      </Animated.View>
    </TouchableOpacity>
  );
}

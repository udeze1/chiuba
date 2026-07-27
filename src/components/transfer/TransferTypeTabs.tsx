import { useEffect, useRef } from "react";
import { Animated, Text, TouchableOpacity, View } from "react-native";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { spacing, radius } from "../../theme/spacing";

type Props = {
  active: "other-bank" | "chiuba";
  onPressOtherBank: () => void;
  onPressChiuba: () => void;
};

// A true segmented control for switching between CHiUBA's two real transfer
// screens (ChiubaTransferScreen / OtherBankTransferScreen) — purely a
// presentation/navigation convenience. Each screen remains its own real
// route with its own untouched business logic; switching tabs calls
// navigation.replace() to the sibling screen (supplied by the caller), the
// same class of navigation any other in-app link already does — no new
// screen, no merged/duplicated transfer logic. Currently only
// OtherBankTransferScreen ever renders this (ChiubaTransferScreen shows no
// switcher at all, per the approved mockups), always with active
// "other-bank" — the sliding indicator and both branches are kept generic
// rather than hardcoded to that one case, so the component stays correct
// if a future screen ever needs the reverse.
//
// A slim pill-shaped track (much shorter than an input field, per the
// mockups) with a solid green indicator that animates its position with
// Animated — a real sliding segment rather than two flat static halves.
export function TransferTypeTabs({ active, onPressOtherBank, onPressChiuba }: Props) {
  const { tokens } = useTheme();
  const slide = useRef(new Animated.Value(active === "chiuba" ? 1 : 0)).current;

  useEffect(() => {
    Animated.timing(slide, {
      toValue: active === "chiuba" ? 1 : 0,
      duration: 260,
      useNativeDriver: false,
    }).start();
  }, [active, slide]);

  const indicatorLeft = slide.interpolate({ inputRange: [0, 1], outputRange: ["0%", "50%"] });

  return (
    <View
      style={{
        flexDirection: "row",
        height: 38,
        borderRadius: radius.full,
        backgroundColor: `${tokens.textSecondary}14`,
        padding: 3,
        marginBottom: spacing.xl,
      }}
    >
      <Animated.View
        style={{
          position: "absolute",
          top: 3,
          bottom: 3,
          left: indicatorLeft,
          width: "50%",
          borderRadius: radius.full,
          backgroundColor: tokens.primary,
        }}
      />
      <TouchableOpacity
        onPress={onPressOtherBank}
        activeOpacity={0.8}
        disabled={active === "other-bank"}
        style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
      >
        <Text style={[typography.button, { fontSize: 13, color: active === "other-bank" ? tokens.onPrimary : tokens.textSecondary }]}>
          To Other Bank
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        onPress={onPressChiuba}
        activeOpacity={0.8}
        disabled={active === "chiuba"}
        style={{ flex: 1, alignItems: "center", justifyContent: "center" }}
      >
        <Text style={[typography.button, { fontSize: 13, color: active === "chiuba" ? tokens.onPrimary : tokens.textSecondary }]}>
          To Chiuba
        </Text>
      </TouchableOpacity>
    </View>
  );
}

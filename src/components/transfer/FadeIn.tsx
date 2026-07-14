import { useEffect, useRef } from "react";
import { Animated } from "react-native";

type Props = {
  children: React.ReactNode;
};

// Gentle fade + rise on mount — used wherever resolved/detected info
// (a matched recipient, an auto-detected bank) appears, so it settles in
// rather than popping. Re-mounts each time the parent's conditional branch
// swaps in this content, so the animation naturally replays per resolution.
export function FadeIn({ children }: Props) {
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(6)).current;

  useEffect(() => {
    Animated.parallel([
      Animated.timing(opacity, { toValue: 1, duration: 220, useNativeDriver: true }),
      Animated.timing(translateY, { toValue: 0, duration: 220, useNativeDriver: true }),
    ]).start();
  }, [opacity, translateY]);

  return <Animated.View style={{ opacity, transform: [{ translateY }] }}>{children}</Animated.View>;
}

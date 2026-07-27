import { useEffect, useRef, useState } from "react";
import { Text } from "react-native";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withDelay,
  withRepeat,
  withSequence,
  Easing,
  runOnJS,
} from "react-native-reanimated";
import { ChiubaLogoField } from "../components/branding/ChiubaLogoField";
import { typography } from "../theme/typography";

// The app's own frozen brand colors (CLAUDE.md §16: Pure White background,
// Primary Green #07B33B) — not theme-resolved, since the splash is a
// pre-personalization brand moment shown before a user's chosen accent
// theme (gold/black/white) is relevant. Matches ChiubaLogoField.tsx's own
// copy of the same green.
const CHIUBA_WHITE = "#FFFFFF";
const CHIUBA_GREEN = "#07B33B";

// Timeline: Entrance ~1.2s (the real brand moment — logos popping in,
// wordmark pop+breathe), a short Hold, then a 0.5s Exit — total ~2.6s.
// The original spec's 3.0s Hold made the full trip closer to 6s in
// practice once real init time is added on top; for a money app, fast
// access to the actual account matters more than lingering on the brand,
// so Hold was cut to ~0.9s (still enough to register the breathing pulse
// without feeling like a wait). MIN_DISPLAY_MS is Entrance+Hold: the splash
// never exits before both the choreography has finished AND the real app
// (session/PIN check) is actually ready — if init is slower than that, the
// idle state (breathing text, floating logos) just continues until it is,
// rather than cutting a real loading state short.
const ENTRANCE_MS = 1200;
const HOLD_MS = 900;
const EXIT_MS = 500;
const MIN_DISPLAY_MS = ENTRANCE_MS + HOLD_MS;

// Text: fades in with a soft pop (slight overshoot, slight undershoot),
// then settles into a continuous gentle breathing pulse — it never fully
// fades back out until the whole screen exits together. No custom
// "rounded" font is loaded anywhere in this project (confirmed — no font
// files under assets/, no useFonts() call anywhere) and none could be
// sourced in this environment; boldness is maximized within the system
// font (weight 800, tight negative letter-spacing) instead of faked.
const TEXT_START_DELAY_MS = 150;
const TEXT_POP_MS = 650;
const BREATHE_HALF_CYCLE_MS = 1800;
const BREATHE_MIN_SCALE = 0.97;
const BREATHE_MAX_SCALE = 1.03;

type SplashScreenProps = {
  /** True once real app initialization (session/PIN check) has finished. */
  appReady: boolean;
  /** Called once the exit fade has fully completed — safe to unmount. */
  onFinished: () => void;
};

export function SplashScreen({ appReady, onFinished }: SplashScreenProps) {
  const containerOpacity = useSharedValue(1);
  const textOpacity = useSharedValue(0);
  const textScale = useSharedValue(0.85);
  const [minTimeElapsed, setMinTimeElapsed] = useState(false);
  const hasStartedExit = useRef(false);

  // Brand appears once (fade + pop), then breathes continuously — never a
  // full fade-out/fade-in loop. The container's own one-shot exit fade
  // (below) is what eventually removes it from screen.
  useEffect(() => {
    textOpacity.value = withDelay(
      TEXT_START_DELAY_MS,
      withTiming(1, { duration: TEXT_POP_MS, easing: Easing.out(Easing.cubic) })
    );
    textScale.value = withDelay(
      TEXT_START_DELAY_MS,
      withSequence(
        withTiming(1.12, { duration: TEXT_POP_MS * 0.55, easing: Easing.out(Easing.cubic) }),
        withTiming(BREATHE_MIN_SCALE, { duration: TEXT_POP_MS * 0.45, easing: Easing.out(Easing.quad) }),
        withRepeat(
          withTiming(BREATHE_MAX_SCALE, { duration: BREATHE_HALF_CYCLE_MS, easing: Easing.inOut(Easing.sin) }),
          -1,
          true
        )
      )
    );
  }, [textOpacity, textScale]);

  // Entrance + Hold = the minimum time the splash stays up, regardless of
  // how fast real init resolves.
  useEffect(() => {
    const timer = setTimeout(() => setMinTimeElapsed(true), MIN_DISPLAY_MS);
    return () => clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!appReady || !minTimeElapsed || hasStartedExit.current) return;
    hasStartedExit.current = true;
    containerOpacity.value = withTiming(0, { duration: EXIT_MS, easing: Easing.inOut(Easing.cubic) }, (finished) => {
      if (finished) runOnJS(onFinished)();
    });
  }, [appReady, minTimeElapsed, containerOpacity, onFinished]);

  const containerAnimatedStyle = useAnimatedStyle(() => ({ opacity: containerOpacity.value }));
  const textAnimatedStyle = useAnimatedStyle(() => ({
    opacity: textOpacity.value,
    transform: [{ scale: textScale.value }],
  }));

  return (
    <Animated.View
      style={[{ flex: 1, backgroundColor: CHIUBA_WHITE, alignItems: "center", justifyContent: "center" }, containerAnimatedStyle]}
    >
      <ChiubaLogoField />
      <Animated.View style={textAnimatedStyle}>
        <Text
          style={[
            typography.display,
            {
              fontSize: 46,
              lineHeight: 52,
              letterSpacing: -0.8,
              fontWeight: "800",
              color: CHIUBA_GREEN,
              textShadowColor: `${CHIUBA_GREEN}55`,
              textShadowOffset: { width: 0, height: 0 },
              textShadowRadius: 16,
            },
          ]}
        >
          Chiuba
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

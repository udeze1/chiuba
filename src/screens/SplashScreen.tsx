import { useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withRepeat,
  withSequence,
  Easing,
  runOnJS,
} from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import { ChiubaLogoMark } from "../components/branding/ChiubaLogoMark";
import { nunito } from "../theme/nunitoFonts";

// Matches the Figma splash design:
// https://www.figma.com/design/3H9zopVULfePGXeqZ21dHL/splash-S?node-id=1-133
// The app's own frozen brand colors (CLAUDE.md §16: Pure White background,
// Primary Green #07B33B) — not theme-resolved, since the splash is a
// pre-personalization brand moment shown before a user's chosen accent
// theme (gold/black/white) is relevant.
const CHIUBA_WHITE = "#FFFFFF";
const CHIUBA_GREEN = "#07B33B";

const LOGO_SIZE = 96;
const GLOW_SIZE = 180;

// Timeline: Entrance ~1.2s (the real brand moment — mark+wordmark popping
// in together), a short Hold, then a 0.5s Exit — total ~2.6s. For a money
// app, fast access to the actual account matters more than lingering on
// the brand, so Hold is kept short (still enough to register the breathing
// pulse without feeling like a wait). MIN_DISPLAY_MS is Entrance+Hold: the
// splash never exits before both the choreography has finished AND the
// real app (session/PIN check) is actually ready — if init is slower than
// that, the idle state (gentle breathing) just continues until it is,
// rather than cutting a real loading state short.
const ENTRANCE_MS = 1200;
const HOLD_MS = 900;
const EXIT_MS = 500;
const MIN_DISPLAY_MS = ENTRANCE_MS + HOLD_MS;

// Lockup (mark + wordmark, animated as one unit): fades in with a soft pop
// (slight overshoot, slight undershoot), then settles into a continuous
// gentle breathing pulse until the screen exits.
const POP_MS = 750;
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
  const lockupOpacity = useSharedValue(0);
  const lockupScale = useSharedValue(0.85);
  const [minTimeElapsed, setMinTimeElapsed] = useState(false);
  const hasStartedExit = useRef(false);

  useEffect(() => {
    lockupOpacity.value = withTiming(1, { duration: POP_MS, easing: Easing.out(Easing.cubic) });
    lockupScale.value = withSequence(
      withTiming(1.08, { duration: POP_MS * 0.6, easing: Easing.out(Easing.cubic) }),
      withTiming(BREATHE_MIN_SCALE, { duration: POP_MS * 0.4, easing: Easing.out(Easing.quad) }),
      withRepeat(
        withTiming(BREATHE_MAX_SCALE, { duration: BREATHE_HALF_CYCLE_MS, easing: Easing.inOut(Easing.sin) }),
        -1,
        true
      )
    );
  }, [lockupOpacity, lockupScale]);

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
  const lockupAnimatedStyle = useAnimatedStyle(() => ({
    opacity: lockupOpacity.value,
    transform: [{ scale: lockupScale.value }],
  }));

  return (
    <Animated.View
      style={[{ flex: 1, backgroundColor: CHIUBA_WHITE, alignItems: "center", justifyContent: "center" }, containerAnimatedStyle]}
    >
      <Animated.View style={[{ alignItems: "center", gap: 20 }, lockupAnimatedStyle]}>
        <View style={{ width: LOGO_SIZE, height: LOGO_SIZE, alignItems: "center", justifyContent: "center" }}>
          <Svg width={GLOW_SIZE} height={GLOW_SIZE} style={{ position: "absolute" }}>
            <Defs>
              <RadialGradient id="splashLogoGlow" cx="50%" cy="50%" r="50%">
                <Stop offset="0%" stopColor={CHIUBA_GREEN} stopOpacity={0.13} />
                <Stop offset="70%" stopColor={CHIUBA_GREEN} stopOpacity={0} />
              </RadialGradient>
            </Defs>
            <Circle cx={GLOW_SIZE / 2} cy={GLOW_SIZE / 2} r={GLOW_SIZE / 2} fill="url(#splashLogoGlow)" />
          </Svg>
          <ChiubaLogoMark size={LOGO_SIZE} variant="gradient" />
        </View>
        <Text
          style={{
            fontFamily: nunito.black,
            fontSize: 38,
            lineHeight: 38,
            letterSpacing: -1.14,
            color: CHIUBA_GREEN,
          }}
        >
          CHiUBA
        </Text>
      </Animated.View>
    </Animated.View>
  );
}

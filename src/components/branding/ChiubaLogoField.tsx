import { useEffect, useId, useMemo } from "react";
import { View, StyleSheet, useWindowDimensions } from "react-native";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withDelay,
  withRepeat,
  withTiming,
  withSequence,
  interpolate,
  Easing,
} from "react-native-reanimated";
import Svg, { Circle, Defs, RadialGradient, Stop } from "react-native-svg";
import { ChiubaLogoMark } from "./ChiubaLogoMark";

// The app's own frozen brand green (CLAUDE.md §16: Primary Green #07B33B) —
// not theme-resolved, since the splash is a pre-personalization brand
// moment shown before a user's chosen accent theme (gold/black/white) is
// relevant. Matches SplashScreen.tsx's own copy of the same constant.
const CHIUBA_GREEN = "#07B33B";

// Sparse and spread out, not a dense texture — a handful of marks per
// screen, each individually noticeable during its own entrance pop, per the
// reference spec (~20-30 marks on a typical phone screen).
const CELL_SIZE = 150;
const ICON_SIZE = 28;
const GLOW_SIZE = ICON_SIZE * 2.6;
const JITTER = 26; // per-mark random offset off its grid slot, for "random positions"

const REST_OPACITY_RANGE: [number, number] = [0.12, 0.24];
const POP_OVERSHOOT_MULT = 1.6; // brief opacity overshoot on entrance, then settles to rest

// Must stay well inside SplashScreen.tsx's own ENTRANCE_MS (1200) — every
// mark's entrance (delay + duration) needs to finish before the entrance
// phase ends, so nothing is still popping in once "Idle State" begins.
const ENTRANCE_WINDOW_MS = 1150;

type CellConfig = {
  key: string;
  x: number;
  y: number;
  restOpacity: number;
  entranceDelay: number;
  entranceDuration: number;
  driftDuration: number;
  driftDelay: number;
  driftX: number;
  riseY: number;
};

function FloatingMark({
  x, y, restOpacity, entranceDelay, entranceDuration, driftDuration, driftDelay, driftX, riseY,
}: Omit<CellConfig, "key">) {
  const entranceOpacity = useSharedValue(0);
  const entranceScale = useSharedValue(0.3);
  const drift = useSharedValue(0);
  const glowGradientId = useId();

  useEffect(() => {
    // Entrance: fade in + scale up from a random position, once, with a
    // staggered per-icon delay — a brief overshoot on both opacity and
    // scale before settling gives the "pop" the spec asks for, rather than
    // a flat linear appear.
    entranceOpacity.value = withDelay(
      entranceDelay,
      withSequence(
        withTiming(Math.min(0.6, restOpacity * POP_OVERSHOOT_MULT), { duration: entranceDuration * 0.6, easing: Easing.out(Easing.cubic) }),
        withTiming(restOpacity, { duration: entranceDuration * 0.4, easing: Easing.out(Easing.quad) })
      )
    );
    entranceScale.value = withDelay(
      entranceDelay,
      withSequence(
        withTiming(1.15, { duration: entranceDuration * 0.65, easing: Easing.out(Easing.cubic) }),
        withTiming(1, { duration: entranceDuration * 0.35, easing: Easing.out(Easing.quad) })
      )
    );

    // Idle float: continuous, independent of entrance — runs from mount,
    // but only becomes visible once the mark has actually faded in. Same
    // gentle sine-eased drift used before ("logos float subtly" in idle).
    drift.value = withDelay(
      driftDelay,
      withRepeat(withTiming(1, { duration: driftDuration, easing: Easing.inOut(Easing.sin) }), -1, true)
    );
  }, [entranceDelay, entranceDuration, restOpacity, driftDelay, driftDuration, entranceOpacity, entranceScale, drift]);

  const markStyle = useAnimatedStyle(() => ({
    opacity: entranceOpacity.value,
    transform: [
      { translateX: interpolate(drift.value, [0, 1], [-driftX, driftX]) },
      { translateY: interpolate(drift.value, [0, 1], [riseY, -riseY]) },
      { scale: entranceScale.value },
    ],
  }));

  // Glow tracks the same entrance opacity as the mark itself (softer, at a
  // fraction of it) so the two always look attached, never desynced.
  const glowStyle = useAnimatedStyle(() => ({
    opacity: entranceOpacity.value * 0.6,
    transform: [
      { translateX: interpolate(drift.value, [0, 1], [-driftX, driftX]) },
      { translateY: interpolate(drift.value, [0, 1], [riseY, -riseY]) },
      { scale: entranceScale.value },
    ],
  }));

  return (
    <View style={{ position: "absolute", left: x, top: y, alignItems: "center", justifyContent: "center" }}>
      {/* Soft glow — real SVG radial gradient (not native View shadow,
          which can't render a colored glow on Android), so it looks the
          same on both platforms. */}
      <Animated.View style={[{ position: "absolute" }, glowStyle]}>
        <Svg width={GLOW_SIZE} height={GLOW_SIZE}>
          <Defs>
            <RadialGradient id={glowGradientId} cx="50%" cy="50%" r="50%">
              <Stop offset="0%" stopColor={CHIUBA_GREEN} stopOpacity={0.55} />
              <Stop offset="100%" stopColor={CHIUBA_GREEN} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Circle cx={GLOW_SIZE / 2} cy={GLOW_SIZE / 2} r={GLOW_SIZE / 2} fill={`url(#${glowGradientId})`} />
        </Svg>
      </Animated.View>
      <Animated.View style={markStyle}>
        <ChiubaLogoMark size={ICON_SIZE} variant="solid" color={CHIUBA_GREEN} opacity={1} />
      </Animated.View>
    </View>
  );
}

/**
 * A sparse field of the CHiUBA mark, each instance fading/scaling in once
 * from a random position with a staggered delay (Entrance), then floating
 * subtly in place forever after (Idle). Purely decorative — never
 * intercepts touches, never affects layout of whatever it's placed behind.
 */
export function ChiubaLogoField() {
  const { width, height } = useWindowDimensions();

  const cells = useMemo<CellConfig[]>(() => {
    const cols = Math.ceil(width / CELL_SIZE) + 1;
    const rows = Math.ceil(height / CELL_SIZE) + 1;
    const gridWidth = cols * CELL_SIZE;
    const gridHeight = rows * CELL_SIZE;
    const offsetX = (width - gridWidth) / 2;
    const offsetY = (height - gridHeight) / 2;

    const [minOpacity, maxOpacity] = REST_OPACITY_RANGE;
    const list: CellConfig[] = [];
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const entranceDuration = 550 + Math.random() * 200;
        list.push({
          key: `${row}-${col}`,
          x: offsetX + col * CELL_SIZE + (Math.random() - 0.5) * JITTER * 2,
          y: offsetY + row * CELL_SIZE + (Math.random() - 0.5) * JITTER * 2,
          restOpacity: minOpacity + Math.random() * (maxOpacity - minOpacity),
          entranceDelay: Math.random() * Math.max(0, ENTRANCE_WINDOW_MS - entranceDuration),
          entranceDuration,
          driftDuration: 4800 + Math.random() * 2600,
          driftDelay: Math.random() * 1200,
          driftX: 4 + Math.random() * 5,
          riseY: 8 + Math.random() * 8,
        });
      }
    }
    return list;
  }, [width, height]);

  return (
    <View style={StyleSheet.absoluteFillObject} pointerEvents="none">
      {cells.map(({ key, ...cell }) => (
        <FloatingMark key={key} {...cell} />
      ))}
    </View>
  );
}

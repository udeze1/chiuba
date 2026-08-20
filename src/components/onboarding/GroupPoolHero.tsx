import { useEffect, useState } from "react";
import { View, Text } from "react-native";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedProps,
  useDerivedValue,
  withTiming,
  withRepeat,
  withSequence,
  withDelay,
  interpolate,
  interpolateColor,
  Extrapolation,
  Easing,
  runOnJS,
  type SharedValue,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { radius, shadows } from "../../theme/spacing";
import { UserAvatar } from "../UserAvatar";
import { formatNaira } from "../../lib/statementDisplay";

const AnimatedPath = Animated.createAnimatedComponent(Path);

// Five members, arranged like a real ajo/esusu circle around the pool — not
// a generic rainbow of abstract dots. "Mary" (the eventual payout recipient
// below) is one of them, matching the reference brief's own example.
const MEMBERS = [
  { name: "Mary Okafor", angle: -90 },   // top
  { name: "Emeka Obi", angle: -18 },     // upper-right
  { name: "Ngozi Eze", angle: 54 },      // lower-right
  { name: "Ifeanyi Uche", angle: 126 },  // lower-left
  { name: "Chidinma Ade", angle: 198 },  // upper-left
] as const;

const CONTRIBUTION = 20000;
const POOL_TOTAL = CONTRIBUTION * MEMBERS.length;
const RECIPIENT = MEMBERS[0];

// Four silent choreography beats — contributions flow in, everyone's
// contribution is marked seen, the recipient is emphasized, then the scene
// settles. There's no on-screen caption for these (the reference shows only
// a plain dot row under the payout card), so the beats are told entirely
// through motion: flow lines, checkmarks, and the payout card's own glow.
const STAGE_COUNT = 4;
const STAGE_DURATION = 2400;

const SCENE_SIZE = 236;
const CENTER = SCENE_SIZE / 2;
const RING_RADIUS = 92;
const AVATAR_SIZE = 42;
const HALO_SIZE = AVATAR_SIZE + 6;

function polar(angleDeg: number, r: number) {
  const rad = (angleDeg * Math.PI) / 180;
  return { x: CENTER + r * Math.cos(rad), y: CENTER + r * Math.sin(rad) };
}

// A gentle inward curve from an avatar's position to the pool's edge — not a
// straight line, so the flow reads as "converging" rather than "colliding."
function flowPath(angleDeg: number): string {
  const start = polar(angleDeg, RING_RADIUS - HALO_SIZE / 2 - 6);
  const end = polar(angleDeg, 52);
  const mid = polar(angleDeg, (RING_RADIUS + 52) / 2 - 7);
  return `M ${start.x} ${start.y} Q ${mid.x} ${mid.y} ${end.x} ${end.y}`;
}

// A small solid triangle at the pool-end of a flow line, pointing inward —
// matching the reference's arrowheads rather than a bare dashed line.
function arrowHead(angleDeg: number): string {
  const end = polar(angleDeg, 50);
  const rad = (angleDeg * Math.PI) / 180;
  const dx = -Math.cos(rad);
  const dy = -Math.sin(rad);
  const px = -dy;
  const py = dx;
  const tip = { x: end.x + dx * 8, y: end.y + dy * 8 };
  const left = { x: end.x + px * 4.5, y: end.y + py * 4.5 };
  const right = { x: end.x - px * 4.5, y: end.y - py * 4.5 };
  return `M ${tip.x} ${tip.y} L ${left.x} ${left.y} L ${right.x} ${right.y} Z`;
}

function FlowLine({ angle, tokens, active, delay }: { angle: number; tokens: { border: string; primary: string }; active: boolean; delay: number }) {
  const progress = useSharedValue(0);

  useEffect(() => {
    progress.value = withDelay(
      delay,
      withRepeat(withTiming(1, { duration: 1800, easing: Easing.inOut(Easing.cubic) }), -1, false)
    );
  }, [progress, delay]);

  const lineProps = useAnimatedProps(() => ({
    strokeDashoffset: interpolate(progress.value, [0, 1], [24, 0]),
    opacity: active ? interpolate(progress.value, [0, 0.15, 0.85, 1], [0.15, 0.85, 0.85, 0.15]) : 0.22,
  }));
  const headProps = useAnimatedProps(() => ({
    opacity: active ? interpolate(progress.value, [0, 0.15, 0.85, 1], [0.2, 1, 1, 0.2]) : 0.28,
  }));

  return (
    <>
      <AnimatedPath
        d={flowPath(angle)}
        stroke={active ? tokens.primary : tokens.border}
        strokeWidth={2.5}
        strokeDasharray="5,6"
        strokeLinecap="round"
        fill="none"
        animatedProps={lineProps}
      />
      <AnimatedPath d={arrowHead(angle)} fill={active ? tokens.primary : tokens.border} animatedProps={headProps} />
    </>
  );
}

function MemberNode({
  member,
  tokens,
  stage,
  isRecipient,
}: {
  member: (typeof MEMBERS)[number];
  tokens: ReturnType<typeof useTheme>["tokens"];
  stage: number;
  isRecipient: boolean;
}) {
  const pos = polar(member.angle, RING_RADIUS);
  const seenPulse = useSharedValue(0);

  useEffect(() => {
    if (stage === 1) {
      seenPulse.value = withTiming(1, { duration: 380, easing: Easing.out(Easing.back(1.6)) });
    } else {
      seenPulse.value = withTiming(0, { duration: 220 });
    }
  }, [stage, seenPulse]);

  const badgeStyle = useAnimatedStyle(() => ({
    opacity: seenPulse.value,
    transform: [{ scale: 0.5 + seenPulse.value * 0.5 }],
  }));

  const ringStyle = useAnimatedStyle(() => ({
    opacity: stage === 2 && isRecipient ? withTiming(1, { duration: 300 }) : withTiming(0, { duration: 200 }),
  }));

  return (
    <View
      style={{
        position: "absolute",
        left: pos.x - HALO_SIZE / 2,
        top: pos.y - HALO_SIZE / 2,
        alignItems: "center",
        width: HALO_SIZE + 40,
        marginLeft: -20,
        zIndex: 2,
      }}
    >
      <Animated.View
        style={[
          { position: "absolute", top: -4, left: HALO_SIZE / 2 + 16, borderRadius: radius.full, borderWidth: 2.5, borderColor: tokens.primary, width: HALO_SIZE + 8, height: HALO_SIZE + 8 },
          ringStyle,
        ]}
      />
      <View style={{ opacity: stage === 2 && !isRecipient ? 0.45 : 1 }}>
        <View
          style={{
            width: HALO_SIZE,
            height: HALO_SIZE,
            borderRadius: HALO_SIZE / 2,
            backgroundColor: tokens.primaryLight,
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <UserAvatar name={member.name} size={AVATAR_SIZE} />
        </View>
        <Animated.View
          style={[
            {
              position: "absolute",
              bottom: -2,
              right: -2,
              width: 18,
              height: 18,
              borderRadius: 9,
              backgroundColor: tokens.primary,
              alignItems: "center",
              justifyContent: "center",
              borderWidth: 2,
              borderColor: tokens.background,
            },
            badgeStyle,
          ]}
        >
          <Text style={{ color: tokens.onPrimary, fontSize: 10, fontWeight: "700" }}>✓</Text>
        </Animated.View>
      </View>
      <View
        style={{
          marginTop: 6,
          paddingHorizontal: 10,
          paddingVertical: 5,
          borderRadius: radius.md,
          backgroundColor: tokens.card,
          borderWidth: 1,
          borderColor: tokens.border,
          alignItems: "center",
        }}
      >
        <Text style={[typography.caption, { color: tokens.primaryDark, fontWeight: "700", fontSize: 12, lineHeight: 14 }]}>
          {formatNaira(CONTRIBUTION)}
        </Text>
        <Text style={[typography.caption, { color: tokens.textSecondary, fontSize: 9, lineHeight: 11, marginTop: 1 }]}>
          contributed
        </Text>
      </View>
    </View>
  );
}

// The hero's center mark: a simple two-tone coin/token — a darker rim
// peeking out beneath a primary-green face with a bold "C" — not the
// frozen staircase brand mark (ChiubaLogoMark), which is a different shape
// reserved for splash/brand surfaces. This is a decorative illustration
// element scoped to this hero only.
function PoolCoin({ tokens }: { tokens: ReturnType<typeof useTheme>["tokens"] }) {
  return (
    <View style={{ width: 61, height: 61, alignItems: "center", justifyContent: "flex-end" }}>
      <View style={{ position: "absolute", bottom: 4, width: 51, height: 15, borderRadius: 11, backgroundColor: tokens.primaryDark }} />
      <View
        style={{
          position: "absolute",
          top: 0,
          width: 55,
          height: 47,
          borderRadius: 24,
          backgroundColor: tokens.primary,
          alignItems: "center",
          justifyContent: "center",
          ...shadows.card,
        }}
      >
        <Text style={{ color: tokens.onPrimary, fontSize: 23, fontWeight: "800", letterSpacing: -1 }}>C</Text>
      </View>
    </View>
  );
}

function PoolCore({ tokens, stage }: { tokens: ReturnType<typeof useTheme>["tokens"]; stage: number }) {
  const [displayAmount, setDisplayAmount] = useState(0);
  const counter = useSharedValue(0);
  const pulse = useSharedValue(1);

  useEffect(() => {
    counter.value = withTiming(POOL_TOTAL, { duration: 1400, easing: Easing.out(Easing.cubic) });
  }, [counter]);

  useDerivedValue(() => {
    runOnJS(setDisplayAmount)(Math.round(counter.value / 1000) * 1000);
  }, [counter]);

  useEffect(() => {
    pulse.value = withRepeat(
      withSequence(
        withTiming(1.045, { duration: 1400, easing: Easing.inOut(Easing.sin) }),
        withTiming(1, { duration: 1400, easing: Easing.inOut(Easing.sin) })
      ),
      -1,
      false
    );
  }, [pulse]);

  const glowStyle = useAnimatedStyle(() => ({ transform: [{ scale: pulse.value }] }));

  return (
    <View style={{ position: "absolute", left: CENTER - 46, top: CENTER - 46, alignItems: "center", zIndex: 1 }}>
      <Animated.View
        style={[
          { width: 92, height: 92, borderRadius: 46, backgroundColor: tokens.primaryLight, alignItems: "center", justifyContent: "center" },
          glowStyle,
        ]}
      >
        <PoolCoin tokens={tokens} />
      </Animated.View>
      <View style={{ position: "absolute", top: 102, alignItems: "center", width: 128 }}>
        <Text style={{ color: tokens.primary, fontWeight: "700", fontSize: 12 }}>Group Pool</Text>
        <Text style={[typography.cardTitle, { color: tokens.textPrimary, marginTop: 2, fontSize: 15 }]}>{formatNaira(displayAmount)}</Text>
        <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 1, fontSize: 10 }]}>
          {stage === 3 ? "settled, together" : "growing together"}
        </Text>
      </View>
    </View>
  );
}

function PayoutCard({ tokens, stage }: { tokens: ReturnType<typeof useTheme>["tokens"]; stage: number }) {
  const emphasis = useSharedValue(0);

  useEffect(() => {
    emphasis.value = withTiming(stage >= 2 ? 1 : 0, { duration: 420, easing: Easing.out(Easing.back(1.3)) });
  }, [stage, emphasis]);

  const cardStyle = useAnimatedStyle(() => ({
    transform: [{ scale: interpolate(emphasis.value, [0, 1], [0.97, 1], Extrapolation.CLAMP) }],
    borderColor: interpolateColor(emphasis.value, [0, 1], [tokens.border, tokens.primary]),
    shadowOpacity: interpolate(emphasis.value, [0, 1], [0.06, 0.16], Extrapolation.CLAMP),
  }));

  const checkStyle = useAnimatedStyle(() => ({
    opacity: emphasis.value,
    transform: [{ scale: 0.4 + emphasis.value * 0.6 }],
  }));

  return (
    <Animated.View
      style={[
        {
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          paddingVertical: 9,
          paddingHorizontal: 14,
          borderRadius: radius.lg,
          backgroundColor: tokens.card,
          borderWidth: 1.5,
          shadowColor: tokens.primary,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 4 },
        },
        cardStyle,
      ]}
    >
      <UserAvatar name={RECIPIENT.name} size={38} />
      <View style={{ flex: 1 }}>
        <Text style={[typography.caption, { color: tokens.textSecondary }]}>Payout to {RECIPIENT.name.split(" ")[0]}</Text>
        <Text style={[typography.cardTitle, { color: tokens.textPrimary }]}>{formatNaira(POOL_TOTAL)}</Text>
        <Text style={[typography.caption, { color: tokens.textSecondary, marginTop: 1, fontSize: 11 }]}>
          fair · transparent · trusted
        </Text>
      </View>
      <Animated.View
        style={[
          { width: 26, height: 26, borderRadius: 13, backgroundColor: tokens.primary, alignItems: "center", justifyContent: "center" },
          checkStyle,
        ]}
      >
        <Text style={{ color: tokens.onPrimary, fontSize: 14, fontWeight: "700" }}>✓</Text>
      </Animated.View>
    </Animated.View>
  );
}

// A few faint accent marks scattered around the ring — matching the
// reference's sprinkled "+" decorations. Purely decorative, absolutely
// positioned so they add no layout height.
const SPARKLES = [
  { top: 4, left: 10, size: 12 },
  { top: 28, left: 198, size: 10 },
  { top: 162, left: 4, size: 10 },
  { top: 178, left: 208, size: 12 },
] as const;

function HeroScene({ stage, tokens }: { stage: number; tokens: ReturnType<typeof useTheme>["tokens"] }) {
  return (
    <View style={{ alignItems: "center" }}>
      <View style={{ width: SCENE_SIZE, height: SCENE_SIZE + 40 }}>
        {SPARKLES.map((s, i) => (
          <Text
            key={i}
            style={{ position: "absolute", top: s.top, left: s.left, fontSize: s.size, color: tokens.border, fontWeight: "700" }}
          >
            +
          </Text>
        ))}
        <Svg width={SCENE_SIZE} height={SCENE_SIZE} style={{ position: "absolute", zIndex: 0 }}>
          {MEMBERS.map((m) => (
            <FlowLine key={m.name} angle={m.angle} tokens={tokens} active={stage === 0} delay={MEMBERS.indexOf(m) * 180} />
          ))}
        </Svg>
        <PoolCore tokens={tokens} stage={stage} />
        {MEMBERS.map((m) => (
          <MemberNode key={m.name} member={m} tokens={tokens} stage={stage} isRecipient={m.name === RECIPIENT.name} />
        ))}
      </View>
      <View style={{ width: "100%", paddingHorizontal: 8, marginTop: 22 }}>
        <PayoutCard tokens={tokens} stage={stage} />
      </View>
    </View>
  );
}

function PaginationDots({ stageValue, tokens }: { stageValue: SharedValue<number>; tokens: { primary: string } }) {
  return (
    <View style={{ flexDirection: "row", justifyContent: "center", gap: 6, marginTop: 18 }}>
      {Array.from({ length: STAGE_COUNT }).map((_, i) => {
        const dotStyle = useAnimatedStyle(() => {
          const width = interpolate(stageValue.value, [i - 1, i, i + 1], [8, 22, 8], Extrapolation.CLAMP);
          const opacity = interpolate(stageValue.value, [i - 1, i, i + 1], [0.4, 1, 0.4], Extrapolation.CLAMP);
          return { width, opacity };
        });
        return (
          <Animated.View
            key={i}
            style={[{ height: 8, borderRadius: 4, backgroundColor: tokens.primary }, dotStyle]}
          />
        );
      })}
    </View>
  );
}

export function GroupPoolHero() {
  const { tokens } = useTheme();
  const [stage, setStage] = useState(0);
  const stageValue = useSharedValue(0);

  // Auto-advancing beats, driven by a timer rather than a scroll gesture —
  // the reference shows a plain (non-interactive) dot row under the payout
  // card, with no swipeable caption strip to drive it.
  useEffect(() => {
    let current = 0;
    const id = setInterval(() => {
      current = (current + 1) % STAGE_COUNT;
      stageValue.value = withTiming(current, { duration: 420, easing: Easing.out(Easing.cubic) });
      setStage(current);
    }, STAGE_DURATION);
    return () => clearInterval(id);
  }, [stageValue]);

  return (
    <View>
      <HeroScene stage={stage} tokens={tokens} />
      <PaginationDots stageValue={stageValue} tokens={tokens} />
    </View>
  );
}

import { useCallback, useEffect, useState } from "react";
import { View, Text, Image, useWindowDimensions, type LayoutChangeEvent } from "react-native";
import Animated, { useSharedValue, useAnimatedStyle, withTiming, Easing } from "react-native-reanimated";
import { SvgXml } from "react-native-svg";
import { ChiubaLogoMark } from "../branding/ChiubaLogoMark";
import { nunito } from "../../theme/nunitoFonts";
import * as A from "./groupPoolHeroAssets";
import type { Box } from "./groupPoolHeroAssets";

// A pixel-accurate reproduction of the current Figma "Group Pool" welcome
// screen (file s9ra0TUuka30XyNAD2Jeeq, node 1:3) — every element below
// positions itself with the exact top/left/width/height percentage Figma
// specified for that node. Two different reference boxes are in play,
// matching Figma's own node tree (see groupPoolHeroAssets.ts's
// ILLUSTRATION_OUTER_REFERENCE_WIDTH comment): the clipped scene (halos,
// flow arrows, ring, cards, labels) is locked to Figma's exact 374.005 x
// 319.957 design ratio via `aspectRatio`, while the photo bubbles and center
// logo — real siblings of that scene, not children of it — resolve against
// the wider unpadded outer box. Both scale to any screen width with no
// manual scaling math, as long as each box's children stay matched to the
// box they were actually specified against.
//
// Figma's own brand greens for this screen (#1A7A30 / #2EA64A / #8FCBA0 /
// #E8F5EC) render a shade lighter/flatter than the app's documented
// tokens.primary green (#07B33B) — literal Figma values are used here
// rather than theme tokens, matching the existing precedent in
// SplashScreen.tsx / ChiubaLogoMark.tsx that pre-personalization brand
// surfaces use fixed brand colors, not theme-resolved ones.
const GREEN_ACCENT = "#2EA64A";
const GREEN_BORDER = "#8FCBA0";
const GRAY_LABEL = "#999999";
const GRAY_FAINT = "#C0C0C0";
const TEXT_DARK = "#111111";

function boxStyle(box: Box) {
  return { position: "absolute" as const, ...box };
}

// A plain `width/height="100%"` prop on SvgXml resolves against the nearest
// *containing block*, not the size implied by an absolutely-positioned
// parent's own top/left/width/height box — passing both on the same node
// would let the 100% win and silently override the box's real width. This
// wrapper isolates the two: the outer View gets sized by the exact Figma
// box, and only then does the inner SvgXml fill 100% of that
// already-correctly-sized parent.
function PositionedSvg({ box, xml }: { box: Box; xml: string }) {
  return (
    <View style={boxStyle(box)}>
      <SvgXml xml={xml} width="100%" height="100%" preserveAspectRatio="none" />
    </View>
  );
}

function ContributionCard({ box, name, amount, scale }: { box: Box; name: string; amount: string; scale: number }) {
  return (
    <View
      style={[
        boxStyle(box),
        {
          backgroundColor: "#FFFFFF",
          borderWidth: A.CARD_BORDER_WIDTH * scale,
          borderColor: GREEN_BORDER,
          borderRadius: A.CARD_CORNER_RADIUS * scale,
          alignItems: "center",
          justifyContent: "center",
        },
      ]}
    >
      <Text style={{ fontFamily: nunito.bold, fontSize: 8.83 * scale, color: TEXT_DARK }}>{name}</Text>
      <Text style={{ fontFamily: nunito.bold, fontSize: 7.791 * scale, color: GREEN_ACCENT }}>{amount}</Text>
    </View>
  );
}

function PhotoBubble({ box, source, scale }: { box: Box; source: number; scale: number }) {
  return (
    <View
      style={[
        boxStyle(box),
        { borderRadius: 999, borderWidth: 1.801 * scale, borderColor: GREEN_BORDER, overflow: "hidden", backgroundColor: "#FFFFFF" },
      ]}
    >
      <Image source={source} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
    </View>
  );
}

function IllustrationScene() {
  const { width: windowWidth } = useWindowDimensions();
  const [measuredOuterWidth, setMeasuredOuterWidth] = useState<number | null>(null);

  const handleLayout = useCallback((event: LayoutChangeEvent) => {
    const width = event.nativeEvent.layout.width;
    setMeasuredOuterWidth((prev) => (prev !== null && Math.abs(prev - width) < 0.5 ? prev : width));
  }, []);

  // One scale factor for the whole composition, derived from the OUTER
  // box's real rendered width against Figma's own outer reference width (see
  // groupPoolHeroAssets.ts's ILLUSTRATION_OUTER_REFERENCE_WIDTH comment). It
  // has to drive three things together, not just the font-sized children —
  // the 8px padding that separates the outer (photo/logo) and inner
  // (everything else) coordinate spaces is itself a literal Figma px value,
  // and leaving it fixed while every %-based box scales around it reopens a
  // small collision at small screen widths, where that constant stops being
  // negligible relative to the rest of the composition. Falls back to an
  // estimate from the window width until the first layout pass lands, so
  // there's no visible jump from an unscaled first paint.
  const outerWidth = measuredOuterWidth ?? Math.max(windowWidth, 0);
  const scale = outerWidth / A.ILLUSTRATION_OUTER_REFERENCE_WIDTH;
  const scenePadding = A.ILLUSTRATION_SCENE_PADDING * scale;

  return (
    // The outer box, unpadded — matches Figma's Container (node 1:24) at its
    // own full ~390.005px width (374.005 scene + 8px + 8px). The photo
    // bubbles and center logo are positioned directly against THIS box,
    // because that's what they're actually siblings of in Figma, not of the
    // narrower clipped scene below.
    <View style={{ width: "100%" }} onLayout={handleLayout}>
      {/* The clipped scene — matches IllustrationVectors (node 1:25): inset
          from the outer box above by the same `scale`, locked to Figma's own
          374.005 x 319.957 design ratio via `aspectRatio`. */}
      <View style={{ paddingHorizontal: scenePadding }}>
        <View style={{ width: "100%", aspectRatio: A.ILLUSTRATION_ASPECT_RATIO }}>
          <View style={{ position: "absolute", inset: 0, overflow: "hidden" }}>
            <PositionedSvg xml={A.SVG_BG_GLOW} box={A.BOX_BG_GLOW} />

            <PositionedSvg xml={A.SVG_HALO} box={A.BOX_HALO_TOP} />
            <PositionedSvg xml={A.SVG_HALO} box={A.BOX_HALO_LEFT} />
            <PositionedSvg xml={A.SVG_HALO} box={A.BOX_HALO_RIGHT} />
            <PositionedSvg xml={A.SVG_HALO} box={A.BOX_HALO_LOWER_LEFT} />
            <PositionedSvg xml={A.SVG_HALO} box={A.BOX_HALO_LOWER_RIGHT} />

            <PositionedSvg xml={A.SVG_FLOW_TOP} box={A.BOX_FLOW_TOP} />
            <PositionedSvg xml={A.SVG_FLOW_LEFT} box={A.BOX_FLOW_LEFT} />
            <PositionedSvg xml={A.SVG_FLOW_RIGHT} box={A.BOX_FLOW_RIGHT} />
            <PositionedSvg xml={A.SVG_FLOW_LOWER_LEFT} box={A.BOX_FLOW_LOWER_LEFT} />
            <PositionedSvg xml={A.SVG_FLOW_LOWER_RIGHT} box={A.BOX_FLOW_LOWER_RIGHT} />

            <PositionedSvg xml={A.SVG_RING} box={A.BOX_RING} />

            <Text style={[boxStyle(A.BOX_GROUP_POOL_LABEL), { fontFamily: nunito.bold, fontSize: 9.349 * scale, color: GRAY_LABEL, textAlign: "center" }]}>
              Group Pool
            </Text>
            <Text style={[boxStyle(A.BOX_GROUP_POOL_AMOUNT), { fontFamily: nunito.bold, fontSize: 17.66 * scale, color: TEXT_DARK, textAlign: "center" }]}>
              ₦100,000
            </Text>
            <Text style={[boxStyle(A.BOX_GROUP_POOL_CAPTION), { fontFamily: nunito.regular, fontSize: 8.311 * scale, color: GRAY_FAINT, textAlign: "center" }]}>
              growing together
            </Text>

            <ContributionCard box={A.BOX_CARD_TOP} name="Ada" amount="₦20,000" scale={scale} />
            <ContributionCard box={A.BOX_CARD_LEFT} name="Obi" amount="₦20,000" scale={scale} />
            <ContributionCard box={A.BOX_CARD_RIGHT} name="Nkechi" amount="₦20,000" scale={scale} />
            <ContributionCard box={A.BOX_CARD_LOWER_LEFT} name="Aisha" amount="₦20,000" scale={scale} />
            <ContributionCard box={A.BOX_CARD_LOWER_RIGHT} name="Femi" amount="₦20,000" scale={scale} />

            <View style={[boxStyle(A.BOX_CONNECTOR_LINE), { alignItems: "center" }]}>
              <SvgXml xml={A.SVG_CONNECTOR_LINE} width="100%" height="100%" />
            </View>
            <View style={[boxStyle(A.BOX_CONNECTOR_ARROW), { alignItems: "center" }]}>
              <SvgXml xml={A.SVG_CONNECTOR_ARROW} width="100%" height="100%" />
            </View>

            <PositionedSvg xml={A.SVG_SPARKLE_1} box={A.BOX_SPARKLE_1} />
            <PositionedSvg xml={A.SVG_SPARKLE_2} box={A.BOX_SPARKLE_2} />
            <PositionedSvg xml={A.SVG_SPARKLE_3} box={A.BOX_SPARKLE_3} />
            <PositionedSvg xml={A.SVG_SPARKLE_4} box={A.BOX_SPARKLE_4} />
            <PositionedSvg xml={A.SVG_SPARKLE_5} box={A.BOX_SPARKLE_5} />
          </View>
        </View>
      </View>

      {/* Unclipped layer — the real photo bubbles and center brand mark
          intentionally bleed past the clipped scene's own edges, matching
          Figma (they're siblings of the clipped group there too, not
          children of it), and get naturally cropped by the screen edge. */}
      <PhotoBubble box={A.BOX_PHOTO_TOP} source={A.PHOTO_TOP} scale={scale} />
      <PhotoBubble box={A.BOX_PHOTO_LEFT} source={A.PHOTO_LEFT} scale={scale} />
      <PhotoBubble box={A.BOX_PHOTO_RIGHT} source={A.PHOTO_RIGHT} scale={scale} />
      <PhotoBubble box={A.BOX_PHOTO_LOWER_LEFT} source={A.PHOTO_LOWER_LEFT} scale={scale} />
      <PhotoBubble box={A.BOX_PHOTO_LOWER_RIGHT} source={A.PHOTO_LOWER_RIGHT} scale={scale} />

      <View style={[boxStyle(A.BOX_CENTER_LOGO), { alignItems: "center", justifyContent: "center" }]}>
        <ChiubaLogoMark size={79 * scale} variant="gradient" />
      </View>
    </View>
  );
}

function PayoutCard() {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderRadius: 16,
        backgroundColor: "#FFFFFF",
        borderWidth: 1.801,
        borderColor: "#B4E0C2",
        shadowColor: "#1E8B35",
        shadowOpacity: 0.07,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
        elevation: 2,
      }}
    >
      <View style={{ width: 48, height: 48 }}>
        <View style={{ width: 48, height: 48, borderRadius: 24, borderWidth: 1.801, borderColor: GREEN_BORDER, overflow: "hidden" }}>
          <Image source={A.PHOTO_RIGHT} style={{ width: "100%", height: "100%" }} resizeMode="cover" />
        </View>
        <View
          style={{
            position: "absolute",
            right: -2,
            bottom: -2,
            width: 16,
            height: 16,
            borderRadius: 8,
            backgroundColor: GREEN_ACCENT,
            borderWidth: 1.801,
            borderColor: "#FFFFFF",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <SvgXml xml={A.SVG_CHECK_ICON} width={8} height={8} />
        </View>
      </View>

      <View style={{ flex: 1 }}>
        <Text style={{ fontFamily: nunito.bold, fontSize: 11, color: GREEN_ACCENT }}>Payout to Nkechi</Text>
        <Text style={{ fontFamily: nunito.black, fontSize: 20, color: TEXT_DARK, marginTop: 1 }}>₦100,000</Text>
        <Text style={{ fontFamily: nunito.medium, fontSize: 9.5, color: "#B0B0B0", marginTop: 2 }}>fair · transparent · trusted</Text>
      </View>
    </View>
  );
}

export function GroupPoolHero() {
  const opacity = useSharedValue(0);

  useEffect(() => {
    opacity.value = withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) });
  }, [opacity]);

  const style = useAnimatedStyle(() => ({ opacity: opacity.value }));

  return (
    <Animated.View style={style}>
      <IllustrationScene />
      <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
        <PayoutCard />
      </View>
    </Animated.View>
  );
}

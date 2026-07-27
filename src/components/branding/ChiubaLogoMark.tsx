import { useId } from "react";
import Svg, { Path, Defs, LinearGradient, Stop } from "react-native-svg";

// Same path data as assets/branding/chiuba-logo.svg — see that file's header
// comment for how the shape is constructed (two solid polygons around a real
// transparent "staircase" channel, not a white cutout). Kept in sync by hand
// since this project doesn't run an SVG-to-component build step; the static
// .svg is the portable design/export asset, this component is how the app
// actually renders the mark.
const UPPER_PATH =
  "M100,18 L46,124 L67.75,124 L67.75,113.5 L89.5,113.5 L89.5,103 L111.25,103 L111.25,92.5 L133,92.5 L133,82 Z";
const LOWER_PATH =
  "M18,178 L43,130 L66.25,130 L66.25,119.5 L89.5,119.5 L89.5,109 L112.75,109 L112.75,98.5 L136,98.5 L136,88 L182,178 Z";

type ChiubaLogoMarkProps = {
  /** Rendered width/height in px — the mark's viewBox is square. */
  size?: number;
  /**
   * "solid" (default) fills both polygons with a single flat color — the
   * right choice for many small/low-opacity instances (a repeating
   * background watermark), where a gradient would be imperceptible but
   * still costs an extra <Defs> per instance. "gradient" renders the real
   * two-tone brand mark (lighter apex fading to the dark green base) for a
   * single, larger, full-opacity use (e.g. an about/brand screen).
   */
  variant?: "solid" | "gradient";
  /** Fill color for variant="solid". Ignored for variant="gradient". */
  color?: string;
  /** Overall mark opacity, 0–1. */
  opacity?: number;
};

// Brand-fixed tones (CLAUDE.md §16): Primary Green #07B33B, Dark Green Text
// #0B5D2A, plus one lighter hand-picked tint for the gradient's top stop —
// not theme-resolved, since the mark's own brand colors shouldn't shift with
// a user's chosen accent theme (gold/black/white).
const GRADIENT_TOP = "#3DDC66";
const GRADIENT_MID = "#07B33B";
const GRADIENT_BOTTOM = "#0B5D2A";

export function ChiubaLogoMark({
  size = 48,
  variant = "solid",
  color = GRADIENT_MID,
  opacity = 1,
}: ChiubaLogoMarkProps) {
  const reactId = useId();
  const upperGradientId = `chiuba-logo-upper-${reactId}`;
  const lowerGradientId = `chiuba-logo-lower-${reactId}`;

  return (
    <Svg width={size} height={size} viewBox="0 0 200 200" opacity={opacity}>
      {variant === "gradient" && (
        <Defs>
          <LinearGradient id={upperGradientId} x1="100" y1="18" x2="100" y2="124" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={GRADIENT_TOP} />
            <Stop offset="1" stopColor={GRADIENT_MID} />
          </LinearGradient>
          <LinearGradient id={lowerGradientId} x1="100" y1="88" x2="100" y2="178" gradientUnits="userSpaceOnUse">
            <Stop offset="0" stopColor={GRADIENT_MID} />
            <Stop offset="1" stopColor={GRADIENT_BOTTOM} />
          </LinearGradient>
        </Defs>
      )}
      <Path d={UPPER_PATH} fill={variant === "gradient" ? `url(#${upperGradientId})` : color} />
      <Path d={LOWER_PATH} fill={variant === "gradient" ? `url(#${lowerGradientId})` : color} />
    </Svg>
  );
}

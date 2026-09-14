// Real assets and exact layout data pulled from the current Figma "Group
// Pool" welcome screen (file s9ra0TUuka30XyNAD2Jeeq, node 1:3) via the Figma
// MCP get_design_context/get_metadata/download_assets tools, and committed
// locally rather than referenced by the Figma-hosted URL (which expires ~7
// days after export) — see assets/illustrations/welcome/ for the downloaded
// JPG/SVG source files this module wraps.
//
// This replaces an earlier version of this file built against a different,
// older Figma file (7wqfSVeoLtVLHVVNQqqos2) — the two files differ in scene
// proportions (8px scene inset here vs 12px there), member photos/names, the
// contribution-card style (a bordered name+amount card here vs a pill+
// "contributed" caption there), and several typography/shadow details. Every
// number below was recomputed fresh from this file's own metadata, not
// carried over.
//
// Every position below is a literal top/left/width/height percentage derived
// from Figma's own x/y/width/height for each node, expressed against the
// relevant reference box (see the two reference widths below). Because the
// box that hosts them is rendered with a locked aspectRatio (see
// GroupPoolHero.tsx), a percentage of that box's width/height always
// resolves back to the same physical px Figma specified, at any screen
// width — no manual scaling math needed.

export type Box = {
  top?: `${number}%`;
  left?: `${number}%`;
  width?: `${number}%`;
  height?: `${number}%`;
};

// The clipped scene (IllustrationVectors, node 1:25): 374.005 x 319.957.
export const ILLUSTRATION_ASPECT_RATIO = 374.005 / 319.957;

// The outer Container (node 1:24), which hosts the scene above inset by 8px
// on each side, plus the photo bubbles and center logo as direct siblings of
// the scene (not children of it) — see BOX_PHOTO_* / BOX_CENTER_LOGO below,
// which are percentages of THIS wider box, not the inner scene.
export const ILLUSTRATION_OUTER_REFERENCE_WIDTH = 390.005;
export const ILLUSTRATION_SCENE_PADDING = 8;

// ── Real member photos (Figma-exported, bundled locally) ───────────────────
export const PHOTO_TOP = require("../../../assets/illustrations/welcome/photo-top-ada.jpg");
export const PHOTO_LEFT = require("../../../assets/illustrations/welcome/photo-left-obi.jpg");
export const PHOTO_RIGHT = require("../../../assets/illustrations/welcome/photo-right-nkechi.jpg");
export const PHOTO_LOWER_LEFT = require("../../../assets/illustrations/welcome/photo-lower-left-aisha.jpg");
export const PHOTO_LOWER_RIGHT = require("../../../assets/illustrations/welcome/photo-lower-right-femi.jpg");

// ── Decorative vector artwork, inlined as raw SVG XML ───────────────────────
// No SVG-to-component build step exists in this project (matches
// ChiubaLogoMark.tsx's own precedent), so these render at runtime via
// react-native-svg's SvgXml rather than importing the .svg files directly.
// Each string is a byte-for-byte copy of the corresponding file in
// assets/illustrations/welcome/ (the committed source-of-truth export).

export const SVG_BG_GLOW = `<svg viewBox="0 0 373.976 328.268" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M186.988 328.268C290.258 328.268 373.976 254.782 373.976 164.134C373.976 73.4852 290.258 0 186.988 0C83.7173 0 0 73.4852 0 164.134C0 254.782 83.7173 328.268 186.988 328.268Z" fill="url(#paint0_radial_0_20)"/>
<defs><radialGradient id="paint0_radial_0_20" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(186.988 154.286) scale(194.467 170.699)">
<stop stop-color="#A8DCBA" stop-opacity="0.4"/><stop offset="0.55" stop-color="#BEEACE" stop-opacity="0.13"/><stop offset="1" stop-color="#CCF0DA" stop-opacity="0"/>
</radialGradient></defs></svg>`;

// The soft green halo behind each avatar bubble — a plain flat-fill circle,
// reused identically behind all five positions.
export const SVG_HALO = `<svg viewBox="0 0 56.0964 56.0964" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M28.0482 56.0964C43.5388 56.0964 56.0964 43.5388 56.0964 28.0482C56.0964 12.5576 43.5388 0 28.0482 0C12.5576 0 0 12.5576 0 28.0482C0 43.5388 12.5576 56.0964 28.0482 56.0964Z" fill="#E8F5EC"/></svg>`;

export const SVG_RING = `<svg viewBox="0 0 174.522 174.522" fill="none" xmlns="http://www.w3.org/2000/svg">
<path d="M87.261 174.522C135.454 174.522 174.522 135.454 174.522 87.261C174.522 39.0681 135.454 0 87.261 0C39.0681 0 0 39.0681 0 87.261C0 135.454 39.0681 174.522 87.261 174.522Z" fill="url(#paint0_radial_0_35)"/>
<path d="M87.261 153.746C123.979 153.746 153.746 123.979 153.746 87.261C153.746 50.5426 123.979 20.7764 87.261 20.7764C50.5426 20.7764 20.7764 50.5426 20.7764 87.261C20.7764 123.979 50.5426 153.746 87.261 153.746Z" fill="url(#paint1_radial_0_35)"/>
<path d="M87.261 141.28C117.095 141.28 141.28 117.095 141.28 87.261C141.28 57.4273 117.095 33.2423 87.261 33.2423C57.4273 33.2423 33.2423 57.4273 33.2423 87.261C33.2423 117.095 57.4273 141.28 87.261 141.28Z" fill="url(#paint2_radial_0_35)"/>
<path d="M87.261 138.163C110.21 138.163 128.814 119.559 128.814 96.6104C128.814 73.6614 110.21 55.0575 87.261 55.0575C64.312 55.0575 45.7081 73.6614 45.7081 96.6104C45.7081 119.559 64.312 138.163 87.261 138.163Z" fill="#145C26"/>
<path d="M87.261 134.008C110.21 134.008 128.814 115.404 128.814 92.4551C128.814 69.5061 110.21 50.9022 87.261 50.9022C64.312 50.9022 45.7081 69.5061 45.7081 92.4551C45.7081 115.404 64.312 134.008 87.261 134.008Z" fill="#1A7A33"/>
<path d="M87.261 130.891C110.21 130.891 128.814 112.288 128.814 89.3386C128.814 66.3896 110.21 47.7858 87.261 47.7858C64.312 47.7858 45.7081 66.3896 45.7081 89.3386C45.7081 112.288 64.312 130.891 87.261 130.891Z" fill="#229040"/>
<path d="M87.261 128.814C110.21 128.814 128.814 110.21 128.814 87.261C128.814 64.312 110.21 45.7081 87.261 45.7081C64.312 45.7081 45.7081 64.312 45.7081 87.261C45.7081 110.21 64.312 128.814 87.261 128.814Z" fill="white"/>
<path opacity="0.5" d="M87.261 128.814C110.21 128.814 128.814 110.21 128.814 87.261C128.814 64.312 110.21 45.7081 87.261 45.7081C64.312 45.7081 45.7081 64.312 45.7081 87.261C45.7081 110.21 64.312 128.814 87.261 128.814Z" stroke="#8FCBA0" stroke-width="1.55823"/>
<defs>
<radialGradient id="paint0_radial_0_35" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(87.261 87.261) scale(87.261)"><stop stop-color="#90E0A8" stop-opacity="0.18"/><stop offset="1" stop-color="#90E0A8" stop-opacity="0"/></radialGradient>
<radialGradient id="paint1_radial_0_35" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(87.261 87.261) scale(66.4846)"><stop stop-color="#6AD48A" stop-opacity="0.32"/><stop offset="1" stop-color="#6AD48A" stop-opacity="0"/></radialGradient>
<radialGradient id="paint2_radial_0_35" cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(87.261 87.261) scale(54.0187)"><stop stop-color="#52C872" stop-opacity="0.5"/><stop offset="1" stop-color="#52C872" stop-opacity="0"/></radialGradient>
</defs></svg>`;

// Dashed "flow" arrows connecting each avatar into the ring. Each is a
// distinct exported path (not a mirrored reuse of one asset) — direction
// verified against the actual arrowhead endpoint in each file so every
// arrow correctly points inward toward the ring from its own position.
export const SVG_FLOW_TOP = `<svg viewBox="0 0 6.23293 45.1887" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M3.11647 0.779116C3.11647 22.2481 3.11647 36.7916 3.11647 44.4096" stroke="#90CDA4" stroke-width="1.55823" stroke-linecap="round" stroke-dasharray="4.67 3.12"/><path opacity="0.8" d="M3.11647 44.4096L4.23472e-06 38.1767H6.23293L3.11647 44.4096Z" fill="#2EA64A"/></svg>`;
export const SVG_FLOW_LEFT = `<svg viewBox="0 0 68.5554 15.6743" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M0.779312 7.01314C24.4493 -3.4013 46.7816 -0.773969 67.7762 14.8951" stroke="#90CDA4" stroke-width="1.55823" stroke-linecap="round" stroke-dasharray="4.67 3.12"/><path opacity="0.8" d="M67.7762 14.8951L60.9171 13.6646L64.6451 8.66953L67.7762 14.8951Z" fill="#2EA64A"/></svg>`;
export const SVG_FLOW_RIGHT = `<svg viewBox="0 0 68.5553 15.6743" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M67.776 7.01314C44.1061 -3.4013 21.7738 -0.773969 0.779163 14.8951" stroke="#90CDA4" stroke-width="1.55823" stroke-linecap="round" stroke-dasharray="4.67 3.12"/><path opacity="0.8" d="M0.779163 14.8951L3.91026 8.66953L7.63829 13.6646L0.779163 14.8951Z" fill="#2EA64A"/></svg>`;
export const SVG_FLOW_LOWER_LEFT = `<svg viewBox="0 0 66.6002 55.5761" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M0.779209 54.7969C21.5546 41.3694 43.2352 23.3635 65.8211 0.779116" stroke="#90CDA4" stroke-width="1.55823" stroke-linecap="round" stroke-dasharray="4.67 3.12"/><path opacity="0.8" d="M65.8211 0.779116L63.6172 7.39006L59.21 2.98257L65.8211 0.779116Z" fill="#2EA64A"/></svg>`;
export const SVG_FLOW_LOWER_RIGHT = `<svg viewBox="0 0 66.6002 55.5761" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M65.8209 54.7969C45.0456 41.3694 23.365 23.3635 0.779116 0.779116" stroke="#90CDA4" stroke-width="1.55823" stroke-linecap="round" stroke-dasharray="4.67 3.12"/><path opacity="0.8" d="M0.779116 0.779116L7.39021 2.98257L2.983 7.39006L0.779116 0.779116Z" fill="#2EA64A"/></svg>`;

export const SVG_CONNECTOR_LINE = `<svg viewBox="0 0 1.55823 29.6064" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M0.779116 0.779116V28.8273" stroke="#90CDA4" stroke-width="1.55823" stroke-linecap="round" stroke-dasharray="4.16 3.12"/></svg>`;
export const SVG_CONNECTOR_ARROW = `<svg viewBox="0 0 9.34939 5.19411" fill="none" xmlns="http://www.w3.org/2000/svg"><path opacity="0.8" d="M0 0H9.34939L4.6747 5.19411L0 0Z" fill="#2EA64A"/></svg>`;
export const SVG_CHECK_ICON = `<svg viewBox="0 0 7.99049 7.99049" fill="none" xmlns="http://www.w3.org/2000/svg"><path d="M1.49822 3.99525L3.29608 5.79311L6.49227 2.19738" stroke="white" stroke-width="1.49822" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

// Sparkle opacity increases with size in the source file (0.30 → 0.50 across
// the five), so each is kept as its own literal export rather than a shared
// generator function.
export const SVG_SPARKLE_1 = `<svg viewBox="0 0 14.7513 14.7513" fill="none" xmlns="http://www.w3.org/2000/svg"><g opacity="0.5"><path d="M0.623293 7.37564H14.128" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/><path d="M7.37563 0.623293V14.128" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/></g></svg>`;
export const SVG_SPARKLE_2 = `<svg viewBox="0 0 10.596 10.596" fill="none" xmlns="http://www.w3.org/2000/svg"><g opacity="0.42"><path d="M0.623293 5.29799H9.97269" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/><path d="M5.29798 0.623293V9.97269" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/></g></svg>`;
export const SVG_SPARKLE_3 = `<svg viewBox="0 0 9.55716 9.55716" fill="none" xmlns="http://www.w3.org/2000/svg"><g opacity="0.35"><path d="M0.623293 4.77858H8.93386" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/><path d="M4.77858 0.623293V8.93386" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/></g></svg>`;
export const SVG_SPARKLE_4 = `<svg viewBox="0 0 11.6348 11.6348" fill="none" xmlns="http://www.w3.org/2000/svg"><g opacity="0.45"><path d="M0.623293 5.8174H11.0115" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/><path d="M5.81738 0.623293V11.0115" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/></g></svg>`;
export const SVG_SPARKLE_5 = `<svg viewBox="0 0 8.51834 8.51834" fill="none" xmlns="http://www.w3.org/2000/svg"><g opacity="0.3"><path d="M0.623293 4.25917H7.89504" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/><path d="M4.25917 0.623293V7.89504" stroke="#96CFA4" stroke-width="1.24659" stroke-linecap="round"/></g></svg>`;

// ── Exact Figma layout boxes ─────────────────────────────────────────────
// Percentages of the 374.005 x 319.957 clipped scene (IllustrationVectors,
// node 1:25), computed from each node's own x/y/width/height against that
// reference.
export const BOX_BG_GLOW: Box = { top: "-5.195%", left: "0%", width: "100%", height: "102.598%" };
export const BOX_RING: Box = { top: "16.234%", left: "26.667%", width: "46.666%", height: "54.545%" };

export const BOX_HALO_TOP: Box = { top: "-2.273%", left: "42.500%", width: "15.000%", height: "17.533%" };
export const BOX_HALO_LEFT: Box = { top: "29.545%", left: "4.727%", width: "15.000%", height: "17.533%" };
export const BOX_HALO_RIGHT: Box = { top: "29.545%", left: "80.276%", width: "15.000%", height: "17.533%" };
export const BOX_HALO_LOWER_LEFT: Box = { top: "66.558%", left: "9.726%", width: "15.000%", height: "17.533%" };
export const BOX_HALO_LOWER_RIGHT: Box = { top: "66.558%", left: "75.276%", width: "15.000%", height: "17.533%" };

export const BOX_FLOW_TOP: Box = { top: "14.935%", left: "49.166%", width: "1.667%", height: "13.637%" };
export const BOX_FLOW_LEFT: Box = { top: "37.348%", left: "19.397%", width: "17.914%", height: "4.413%" };
export const BOX_FLOW_RIGHT: Box = { top: "37.348%", left: "62.689%", width: "17.914%", height: "4.413%" };
export const BOX_FLOW_LOWER_LEFT: Box = { top: "53.047%", left: "22.780%", width: "17.391%", height: "16.883%" };
export const BOX_FLOW_LOWER_RIGHT: Box = { top: "53.047%", left: "59.829%", width: "17.391%", height: "16.883%" };

export const BOX_GROUP_POOL_LABEL: Box = { top: "60.066%", left: "43.067%", width: "13.369%", height: "4.063%" };
export const BOX_GROUP_POOL_AMOUNT: Box = { top: "62.664%", left: "39.446%", width: "21.128%", height: "7.501%" };
export const BOX_GROUP_POOL_CAPTION: Box = { top: "69.480%", left: "41.251%", width: "17.379%", height: "3.438%" };

export const BOX_CONNECTOR_LINE: Box = { top: "75.323%", left: "49.792%", width: "0.417%", height: "8.766%" };
export const BOX_CONNECTOR_ARROW: Box = { top: "84.092%", left: "48.750%", width: "2.500%", height: "1.623%" };

export const BOX_SPARKLE_1: Box = { top: "17.371%", left: "37.084%", width: "3.612%", height: "4.221%" };
export const BOX_SPARKLE_2: Box = { top: "29.061%", left: "92.635%", width: "2.500%", height: "2.922%" };
export const BOX_SPARKLE_3: Box = { top: "74.677%", left: "5.004%", width: "2.222%", height: "2.597%" };
export const BOX_SPARKLE_4: Box = { top: "71.102%", left: "92.497%", width: "2.778%", height: "3.247%" };
export const BOX_SPARKLE_5: Box = { top: "4.058%", left: "26.257%", width: "1.945%", height: "2.273%" };

// The five name+amount contribution cards (node 1:56/60/64/68/72 groups).
// Card background is a plain white rounded rect with a green border (corner
// radius 7.272, border 0.935, both design px at reference scale) — simple
// enough to render as a styled View rather than an imported SVG, unlike the
// icon/illustration shapes above which have real path geometry.
export const CARD_CORNER_RADIUS = 7.272;
export const CARD_BORDER_WIDTH = 0.935;

export const BOX_CARD_TOP: Box = { top: "1.623%", left: "58.334%", width: "16.111%", height: "9.741%" };
export const BOX_CARD_LEFT: Box = { top: "48.052%", left: "4.171%", width: "16.111%", height: "9.741%" };
export const BOX_CARD_RIGHT: Box = { top: "48.052%", left: "79.722%", width: "16.111%", height: "9.741%" };
export const BOX_CARD_LOWER_LEFT: Box = { top: "85.067%", left: "9.170%", width: "16.111%", height: "9.741%" };
export const BOX_CARD_LOWER_RIGHT: Box = { top: "85.067%", left: "74.723%", width: "16.111%", height: "9.741%" };

// Percentages of the wider 390.005 x 319.957 outer Container (node 1:24) —
// the photo bubbles and center logo are real siblings of the clipped scene
// there, not children of it, so they're positioned against this box instead
// (see ILLUSTRATION_OUTER_REFERENCE_WIDTH above).
export const BOX_CENTER_LOGO: Box = { top: "31.155%", left: "39.866%", width: "20.256%", height: "24.690%" };
export const BOX_PHOTO_TOP: Box = { top: "-1.011%", left: "43.840%", width: "12.308%", height: "15.002%" };
export const BOX_PHOTO_LEFT: Box = { top: "30.804%", left: "6.067%", width: "12.308%", height: "15.002%" };
export const BOX_PHOTO_RIGHT: Box = { top: "30.804%", left: "81.613%", width: "12.308%", height: "15.002%" };
export const BOX_PHOTO_LOWER_LEFT: Box = { top: "67.816%", left: "11.066%", width: "12.308%", height: "15.002%" };
export const BOX_PHOTO_LOWER_RIGHT: Box = { top: "67.816%", left: "76.614%", width: "12.308%", height: "15.002%" };

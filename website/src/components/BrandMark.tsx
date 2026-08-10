// Reused verbatim from assets/branding/chiuba-logo.svg (the app's own
// source-of-truth mark) — same path data as
// src/components/branding/ChiubaLogoMark.tsx in the mobile app, so the
// website and the app render the identical mark.
export function BrandMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 200 200"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      role="img"
      aria-label="CHiUBA"
    >
      <defs>
        <linearGradient id="chiuba-mark-upper" x1="100" y1="18" x2="100" y2="124" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#3DDC66" />
          <stop offset="1" stopColor="#07B33B" />
        </linearGradient>
        <linearGradient id="chiuba-mark-lower" x1="100" y1="88" x2="100" y2="178" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#07B33B" />
          <stop offset="1" stopColor="#0B5D2A" />
        </linearGradient>
      </defs>
      <path
        d="M100,18 L46,124 L67.75,124 L67.75,113.5 L89.5,113.5 L89.5,103 L111.25,103 L111.25,92.5 L133,92.5 L133,82 Z"
        fill="url(#chiuba-mark-upper)"
      />
      <path
        d="M18,178 L43,130 L66.25,130 L66.25,119.5 L89.5,119.5 L89.5,109 L112.75,109 L112.75,98.5 L136,98.5 L136,88 L182,178 Z"
        fill="url(#chiuba-mark-lower)"
      />
    </svg>
  );
}

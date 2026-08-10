// Original, hand-authored line icons for the "Everyday Money" section —
// consistent 1.6 stroke weight, rounded joins, single color (currentColor)
// so they inherit the brand green wherever they're placed. Deliberately
// minimal, no icon library dependency.

type IconProps = { size?: number };

const common = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export function SendReceiveIcon({ size = 28 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path {...common} d="M6 11 L16 6 L26 11" />
      <path {...common} d="M16 6 V19" />
      <path {...common} d="M26 21 L16 26 L6 21" />
      <path {...common} d="M16 26 V13" />
    </svg>
  );
}

export function BillsIcon({ size = 28 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path {...common} d="M9 4 H23 V27 L19.5 25 L16 27 L12.5 25 L9 27 Z" />
      <path {...common} d="M13 11 H19" />
      <path {...common} d="M13 16 H19" />
      <path {...common} d="M13 21 H16.5" />
    </svg>
  );
}

export function GroceriesIcon({ size = 28 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path {...common} d="M6 12 H26 L24 27 H8 Z" />
      <path {...common} d="M11 12 V9 a5 5 0 0 1 10 0 V12" />
    </svg>
  );
}

export function HoldMoneyIcon({ size = 28 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path {...common} d="M5 10 H24 a3 3 0 0 1 3 3 V22 a3 3 0 0 1 -3 3 H8 a3 3 0 0 1 -3 -3 Z" />
      <path {...common} d="M5 10 V8 a2 2 0 0 1 2 -2 H21" />
      <circle {...common} cx="22" cy="17" r="1.6" />
    </svg>
  );
}

export function ManagePaymentsIcon({ size = 28 }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect {...common} x="4" y="8" width="24" height="16" rx="3" />
      <path {...common} d="M4 13 H28" />
      <path {...common} d="M9 19 H14" />
    </svg>
  );
}

// Original, hand-authored line icons — consistent stroke weight, rounded
// joins, single color (currentColor). No icon library dependency.

type IconProps = { size?: number };

function Icon({ size = 28, children }: IconProps & { children: React.ReactNode }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const EyeIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M3 16 C7 9 12 7 16 7 C20 7 25 9 29 16 C25 23 20 25 16 25 C12 25 7 23 3 16 Z" />
    <circle cx="16" cy="16" r="4" />
  </Icon>
);

export const PeopleIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="12" cy="11" r="4" />
    <path d="M4 26 C4 21 7.5 18 12 18 C16.5 18 20 21 20 26" />
    <circle cx="23" cy="12" r="3" />
    <path d="M22 18.3 C26 18.6 28 21 28 25" />
  </Icon>
);

export const ShieldIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M16 4 L26 8 V15 C26 21 22 25.5 16 28 C10 25.5 6 21 6 15 V8 Z" />
    <path d="M11.5 16 L14.5 19 L20.5 12.5" />
  </Icon>
);

export const CalendarIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="5" y="7" width="22" height="20" rx="3" />
    <path d="M5 13 H27 M11 4 V9 M21 4 V9" />
    <path d="M11 19 L14 22 L21 16" />
  </Icon>
);

export const PhoneIcon = (p: IconProps) => (
  <Icon {...p}>
    <rect x="9" y="4" width="14" height="24" rx="3" />
    <path d="M14 24 H18" />
  </Icon>
);

export const TargetIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="15" cy="17" r="10" />
    <circle cx="15" cy="17" r="5.5" />
    <circle cx="15" cy="17" r="1.2" />
    <path d="M15 17 L26 6 M22 5 V10 H27" />
  </Icon>
);

export const BinocularsIcon = (p: IconProps) => (
  <Icon {...p}>
    <circle cx="9" cy="21" r="5" />
    <circle cx="23" cy="21" r="5" />
    <path d="M4.5 19 L8 7 H12 V21 M27.5 19 L24 7 H20 V21 M12 13 H20" />
  </Icon>
);

export const PinIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M16 28 C10 21 7 17.5 7 13 a9 9 0 0 1 18 0 C25 17.5 22 21 16 28 Z" />
    <circle cx="16" cy="13" r="3" />
  </Icon>
);

export const StoreIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 12 L7 5 H25 L27 12 Z" />
    <path d="M6 12 V27 H26 V12" />
    <path d="M13 27 V19 H19 V27" />
  </Icon>
);

export const GrowthIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M5 27 H27" />
    <path d="M8 24 V19 M14 24 V15 M20 24 V18" />
    <path d="M6 14 L14 8 L19 11 L26 5 M21 5 H26 V10" />
  </Icon>
);

export const ArrowIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M6 16 H26 M19 9 L26 16 L19 23" />
  </Icon>
);

export const PlayIcon = (p: IconProps) => (
  <Icon {...p}>
    <path d="M12 9 L23 16 L12 23 Z" fill="currentColor" />
  </Icon>
);

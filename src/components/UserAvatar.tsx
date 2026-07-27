import { View, Text, Image, ActivityIndicator } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";

// A small, on-brand palette (not a generic rainbow avatar-generator hue
// wheel) — every generated default avatar stays recognizably CHiUBA green,
// just at a different, deterministic shade per person, so a list of members
// with no photo yet still reads as premium and consistent rather than
// randomly colorful.
const PALETTE = ["#07B33B", "#0B5D2A", "#34BF5C", "#1E8449", "#0E7C3F", "#2E9E52"];

function paletteIndexFor(seed: string): number {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return hash % PALETTE.length;
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export type UserAvatarProps = {
  /** Full display name — drives initials and the deterministic color when there's no photo. */
  name: string;
  /** A stable per-user seed for color selection (falls back to `name` if omitted). Pass the user id when available so two people with the same name still get different colors. */
  seed?: string;
  photoUrl?: string | null;
  size?: number;
  /** Shows a small edit/camera badge in the bottom-right corner. */
  editable?: boolean;
  /** Shows a centered spinner over the avatar (mid-upload). */
  loading?: boolean;
  /** Green "online"/verified dot in the bottom-right — independent of `editable`. */
  showBadge?: boolean;
};

export function UserAvatar({
  name,
  seed,
  photoUrl,
  size = 56,
  editable = false,
  loading = false,
  showBadge = false,
}: UserAvatarProps) {
  const { tokens } = useTheme();
  const color = PALETTE[paletteIndexFor(seed || name || "?")];
  const initials = initialsOf(name || "?");
  const fontSize = Math.max(12, Math.round(size * 0.36));

  return (
    <View style={{ width: size, height: size }}>
      <View
        style={{
          width: size,
          height: size,
          borderRadius: size / 2,
          overflow: "hidden",
          backgroundColor: photoUrl ? tokens.card : color,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {photoUrl ? (
          <Image source={{ uri: photoUrl }} style={{ width: size, height: size }} resizeMode="cover" />
        ) : (
          <Text style={[typography.cardTitle, { fontSize, color: "#FFFFFF", letterSpacing: 0.5 }]}>{initials}</Text>
        )}
        {loading && (
          <View
            style={{
              position: "absolute", top: 0, left: 0, right: 0, bottom: 0,
              backgroundColor: "rgba(0,0,0,0.35)", alignItems: "center", justifyContent: "center",
            }}
          >
            <ActivityIndicator color="#FFFFFF" />
          </View>
        )}
      </View>

      {editable && !loading && (
        <View
          style={{
            position: "absolute",
            bottom: -2,
            right: -2,
            width: Math.max(22, size * 0.32),
            height: Math.max(22, size * 0.32),
            borderRadius: Math.max(11, size * 0.16),
            backgroundColor: tokens.primaryDark,
            alignItems: "center",
            justifyContent: "center",
            borderWidth: 2,
            borderColor: tokens.background,
          }}
        >
          <Ionicons name="camera" size={Math.max(12, size * 0.16)} color={tokens.onPrimary} />
        </View>
      )}

      {showBadge && !editable && (
        <View
          style={{
            position: "absolute",
            bottom: 0,
            right: 0,
            width: Math.max(12, size * 0.22),
            height: Math.max(12, size * 0.22),
            borderRadius: Math.max(6, size * 0.11),
            backgroundColor: tokens.primary,
            borderWidth: 2,
            borderColor: tokens.background,
          }}
        />
      )}
    </View>
  );
}

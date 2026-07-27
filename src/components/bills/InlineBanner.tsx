import { View, Text } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

type BannerTone = "info" | "warning" | "error";

const TONE_ICON: Record<BannerTone, keyof typeof Ionicons.glyphMap> = {
  info: "information-circle",
  warning: "alert-circle",
  error: "close-circle",
};

// Replaces native Alert.alert() across the Bills & Utilities screens — a
// jarring OS-level popup doesn't match a card-based, in-context design
// language. Renders inline, right where the thing it's describing is, and
// distinguishes validation/info (calm) from a real failure (unmistakable).
export function InlineBanner({ tone = "info", message }: { tone?: BannerTone; message: string }) {
  const { tokens } = useTheme();
  const color = tone === "error" ? tokens.error : tokens.warning;

  return (
    <View
      className="rounded-xl px-4 py-3 mb-4 flex-row items-center"
      style={{ backgroundColor: `${color}1A`, borderWidth: 1, borderColor: `${color}33` }}
    >
      <Ionicons name={TONE_ICON[tone]} size={20} color={color} />
      <Text style={[typography.body, { marginLeft: 10, flex: 1, color: tokens.textPrimary }]}>
        {message}
      </Text>
    </View>
  );
}

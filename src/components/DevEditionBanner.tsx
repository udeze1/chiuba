import { View, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

// A permanent strip so nobody mistakes the Developer Edition for the real app, or test money for
// real money. Rendered only when EXPO_PUBLIC_APP_ENV=development (see App.tsx). It never intercepts a touch.
export default function DevEditionBanner() {
  const insets = useSafeAreaInsets();
  return (
    <View pointerEvents="none" style={{ position: "absolute", top: 0, left: 0, right: 0, zIndex: 9999, backgroundColor: "#B45309", paddingTop: insets.top, paddingBottom: 3 }}>
      <Text style={{ color: "#FFFFFF", fontSize: 10, fontWeight: "800", textAlign: "center", letterSpacing: 0.4 }}>
        DEVELOPER EDITION · TEST DATA · NO REAL MONEY
      </Text>
    </View>
  );
}

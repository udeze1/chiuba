import { useEffect } from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, { useSharedValue, useAnimatedStyle, withTiming, withDelay, Easing } from "react-native-reanimated";
import type { RootStackScreenProps } from "../../navigation/types";
import { nunito } from "../../theme/nunitoFonts";
import { ChiubaLogoMark } from "../../components/branding/ChiubaLogoMark";
import { GroupPoolHero } from "../../components/onboarding/GroupPoolHero";

// Literal Figma brand colors (file s9ra0TUuka30XyNAD2Jeeq, node 1:3) —
// matching GroupPoolHero.tsx's own precedent: this is a pre-personalization
// brand screen, so it renders with fixed Figma greens rather than the
// user's theme-selected accent (gold/black/white), which shouldn't be able
// to shift the finalized landing design.
const CHIUBA_WHITE = "#FFFFFF";
const HEADING_GREEN = "#1A7A30";
const CTA_GREEN = "#2EA64A";
const PILL_BG = "#E8F5EC";
const PILL_BORDER = "#8FCBA0";
const BODY_GRAY = "#8A8A8A";
const FOOTER_GRAY = "#A8A8A8";
const FOOTER_GRAY_EMPHASIS = "#777777";

export function WelcomeScreen({
  navigation,
}: RootStackScreenProps<"Welcome">) {
  const headerOpacity = useSharedValue(0);
  const headerY = useSharedValue(12);
  const heroOpacity = useSharedValue(0);

  useEffect(() => {
    headerOpacity.value = withTiming(1, { duration: 480, easing: Easing.out(Easing.cubic) });
    headerY.value = withTiming(0, { duration: 480, easing: Easing.out(Easing.cubic) });
    heroOpacity.value = withDelay(180, withTiming(1, { duration: 520, easing: Easing.out(Easing.cubic) }));
  }, [headerOpacity, headerY, heroOpacity]);

  const headerStyle = useAnimatedStyle(() => ({
    opacity: headerOpacity.value,
    transform: [{ translateY: headerY.value }],
  }));
  const heroStyle = useAnimatedStyle(() => ({ opacity: heroOpacity.value }));

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: CHIUBA_WHITE }}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingBottom: 4, flexGrow: 1, justifyContent: "center" }}
        showsVerticalScrollIndicator={false}
      >
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            justifyContent: "space-between",
            paddingHorizontal: 24,
            paddingTop: 8,
          }}
        >
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <ChiubaLogoMark size={24} variant="gradient" />
            <Text style={{ fontFamily: nunito.black, fontSize: 16, color: HEADING_GREEN, letterSpacing: -0.32 }}>
              CHiUBA
            </Text>
          </View>
          <TouchableOpacity
            style={{
              backgroundColor: PILL_BG,
              borderWidth: 1.801,
              borderColor: PILL_BORDER,
              borderRadius: 999,
              paddingHorizontal: 13,
              paddingVertical: 5,
            }}
            onPress={() => navigation.navigate("MainTabs", { screen: "Home" })}
            activeOpacity={0.75}
          >
            <Text style={{ fontFamily: nunito.bold, fontSize: 11.5, color: CTA_GREEN, letterSpacing: -0.115 }}>
              Guest mode
            </Text>
          </TouchableOpacity>
        </View>

        <Animated.View style={[{ paddingHorizontal: 24, paddingTop: 16 }, headerStyle]}>
          <Text style={{ fontFamily: nunito.black, fontSize: 36, lineHeight: 38.88, color: HEADING_GREEN, letterSpacing: -0.72 }}>
            Esusu{"\n"}without{"\n"}the wahala.
          </Text>
          <Text style={{ fontFamily: nunito.medium, fontSize: 13.5, lineHeight: 20.925, color: BODY_GRAY, marginTop: 8 }}>
            Everyone contributes, everyone sees,{"\n"}nothing disappears.
          </Text>
        </Animated.View>

        <Animated.View style={[{ marginTop: 4 }, heroStyle]}>
          <GroupPoolHero />
        </Animated.View>
      </ScrollView>

      <View style={{ paddingHorizontal: 20, paddingTop: 16, paddingBottom: 20, alignItems: "center" }}>
        <TouchableOpacity
          style={{
            backgroundColor: CTA_GREEN,
            borderRadius: 999,
            paddingVertical: 15,
            alignItems: "center",
            width: "100%",
            shadowColor: CTA_GREEN,
            shadowOpacity: 0.28,
            shadowRadius: 9,
            shadowOffset: { width: 0, height: 4 },
            elevation: 4,
          }}
          onPress={() => navigation.navigate("GetStarted")}
          activeOpacity={0.85}
        >
          <Text style={{ fontFamily: nunito.extraBold, fontSize: 15.5, color: CHIUBA_WHITE, letterSpacing: -0.155 }}>
            Start or join a savings group
          </Text>
        </TouchableOpacity>

        <TouchableOpacity onPress={() => navigation.navigate("GetStarted", { mode: "login" })} activeOpacity={0.7} style={{ marginTop: 12, paddingVertical: 4 }}>
          <Text style={{ fontFamily: nunito.medium, fontSize: 13.5, color: BODY_GRAY }}>
            Already have an account? <Text style={{ fontFamily: nunito.extraBold, color: CTA_GREEN }}>Log in</Text>
          </Text>
        </TouchableOpacity>

        <Text
          style={{
            fontFamily: nunito.medium,
            fontSize: 11,
            lineHeight: 17.6,
            color: FOOTER_GRAY,
            textAlign: "center",
            marginTop: 12,
            paddingHorizontal: 8,
          }}
        >
          CHiUBA is a financial technology platform working with{" "}
          <Text style={{ fontFamily: nunito.semiBold, color: FOOTER_GRAY_EMPHASIS }}>CBN-licensed</Text>{" "}
          financial institution partners.
        </Text>
      </View>
    </SafeAreaView>
  );
}

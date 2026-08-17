import { useEffect } from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Animated, { useSharedValue, useAnimatedStyle, withTiming, withDelay, Easing } from "react-native-reanimated";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { GroupPoolHero } from "../../components/onboarding/GroupPoolHero";

export function WelcomeScreen({
  navigation,
}: RootStackScreenProps<"Welcome">) {
  const { tokens } = useTheme();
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
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <ScrollView
        className="flex-1"
        contentContainerStyle={{ paddingHorizontal: 24, paddingTop: 12, paddingBottom: 4, flexGrow: 1, justifyContent: "center" }}
        showsVerticalScrollIndicator={false}
      >
        <Animated.View style={headerStyle}>
          <Text style={[typography.display, { color: tokens.primary }]}>
            Esusu{"\n"}without{"\n"}the wahala.
          </Text>
          <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 8 }]}>
            Everyone contributes,{"\n"}everyone sees,{"\n"}nothing disappears.
          </Text>
        </Animated.View>

        <Animated.View style={[{ marginTop: 8 }, heroStyle]}>
          <GroupPoolHero />
        </Animated.View>
      </ScrollView>

      <View className="px-6 pb-4 pt-1">
        <TouchableOpacity
          className="rounded-full py-4 items-center mb-3"
          style={{
            backgroundColor: tokens.primary,
            shadowColor: tokens.primary,
            shadowOpacity: 0.4,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
            elevation: 6,
          }}
          onPress={() => navigation.navigate("GetStarted")}
          activeOpacity={0.8}
        >
          <Text style={[typography.button, { color: tokens.onPrimary, textAlign: "center" }]}>
            Start or join a savings group
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="rounded-full py-4 items-center"
          style={{ borderWidth: 2, borderColor: tokens.primary }}
          onPress={() => navigation.navigate("MainTabs", { screen: "Home" })}
          activeOpacity={0.8}
        >
          <Text style={[typography.button, { color: tokens.primary }]}>
            Explore as Guest
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

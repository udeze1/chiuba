import { View, Text, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeTokens } from "../../theme/tokens";
import { typography } from "../../theme/typography";

function ChiubaLogo({ tokens }: { tokens: ThemeTokens }) {
  return (
    <View className="items-center justify-center my-10">
      <View className="relative">
        <View
          className="h-48 w-48 rounded-full items-center justify-center"
          style={{ backgroundColor: tokens.card }}
        >
          <View
            className="h-36 w-36 rounded-full items-center justify-center"
            style={{ backgroundColor: tokens.border }}
          >
            <View className="h-24 w-24 rounded-full items-center justify-center" style={{ backgroundColor: tokens.primary }}>
              <Text style={[typography.display, { color: tokens.onPrimary, fontSize: 48, lineHeight: 52 }]}>C</Text>
            </View>
          </View>
        </View>
        <View
          className="absolute -top-2 right-2 h-5 w-5 rounded-full"
          style={{ backgroundColor: tokens.primary }}
        />
        <View
          className="absolute top-6 -right-3 h-3 w-3 rounded-full"
          style={{ backgroundColor: tokens.primaryDark }}
        />
        <View
          className="absolute -bottom-1 left-4 h-4 w-4 rounded-full"
          style={{ backgroundColor: tokens.primary }}
        />
        <View
          className="absolute bottom-8 -left-2 h-3 w-3 rounded-full"
          style={{ backgroundColor: tokens.primaryLight }}
        />
      </View>

      <View className="flex-row mt-6 gap-2">
        <View className="h-2 w-6 rounded-full" style={{ backgroundColor: tokens.primary }} />
        <View className="h-2 w-2 rounded-full" style={{ backgroundColor: tokens.disabled }} />
        <View className="h-2 w-2 rounded-full" style={{ backgroundColor: tokens.disabled }} />
        <View className="h-2 w-2 rounded-full" style={{ backgroundColor: tokens.disabled }} />
      </View>
    </View>
  );
}

export function WelcomeScreen({
  navigation,
}: RootStackScreenProps<"Welcome">) {
  const { tokens } = useTheme();

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View className="flex-1 px-6 pt-8">
        <Text style={[typography.display, { color: tokens.primary }]}>
          Esusu{"\n"}without{"\n"}the wahala.
        </Text>
        <Text style={[typography.body, { color: tokens.textSecondary, marginTop: 12 }]}>
          Everyone contributes,{"\n"}everyone sees,{"\n"}nothing disappears.
        </Text>

        <ChiubaLogo tokens={tokens} />
      </View>

      <View className="px-6 pb-10">
        <TouchableOpacity
          className="rounded-full py-5 items-center mb-4"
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
            Start an agile with friends{"\n"}or join one near you
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="rounded-full py-5 items-center"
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

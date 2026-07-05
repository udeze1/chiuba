import { View, Text, TouchableOpacity } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import type { RootStackScreenProps } from "../../navigation/types";

function ChiubaLogo() {
  return (
    <View className="items-center justify-center my-10">
      <View className="relative">
        <View
          className="h-48 w-48 rounded-full items-center justify-center"
          style={{ backgroundColor: "#EAF9EF" }}
        >
          <View
            className="h-36 w-36 rounded-full items-center justify-center"
            style={{ backgroundColor: "#D4F0DD" }}
          >
            <View className="h-24 w-24 rounded-full bg-green-500 items-center justify-center">
              <Text className="text-white text-5xl font-bold">C</Text>
            </View>
          </View>
        </View>
        <View
          className="absolute -top-2 right-2 h-5 w-5 rounded-full"
          style={{ backgroundColor: "#07B33B" }}
        />
        <View
          className="absolute top-6 -right-3 h-3 w-3 rounded-full"
          style={{ backgroundColor: "#6DD08A" }}
        />
        <View
          className="absolute -bottom-1 left-4 h-4 w-4 rounded-full"
          style={{ backgroundColor: "#07B33B" }}
        />
        <View
          className="absolute bottom-8 -left-2 h-3 w-3 rounded-full"
          style={{ backgroundColor: "#A8E2BA" }}
        />
      </View>

      <View className="flex-row mt-6 gap-2">
        <View className="h-2 w-6 rounded-full bg-green-500" />
        <View className="h-2 w-2 rounded-full bg-gray-300" />
        <View className="h-2 w-2 rounded-full bg-gray-300" />
        <View className="h-2 w-2 rounded-full bg-gray-300" />
      </View>
    </View>
  );
}

export function WelcomeScreen({
  navigation,
}: RootStackScreenProps<"Welcome">) {
  return (
    <SafeAreaView className="flex-1 bg-white">
      <View className="flex-1 px-6 pt-8">
        <Text className="text-4xl font-bold text-green-500 leading-tight">
          Esusu{"\n"}without{"\n"}the wahala.
        </Text>
        <Text className="text-base text-gray-500 mt-3 leading-relaxed">
          Everyone contributes,{"\n"}everyone sees,{"\n"}nothing disappears.
        </Text>

        <ChiubaLogo />
      </View>

      <View className="px-6 pb-10">
        <TouchableOpacity
          className="bg-green-500 rounded-2xl py-5 items-center mb-4"
          style={{
            shadowColor: "#07B33B",
            shadowOpacity: 0.4,
            shadowRadius: 10,
            shadowOffset: { width: 0, height: 4 },
            elevation: 6,
          }}
          onPress={() => navigation.navigate("GetStarted")}
          activeOpacity={0.8}
        >
          <Text className="text-white text-lg font-bold text-center">
            Start an agile with friends{"\n"}or join one near you
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          className="border-2 border-green-500 rounded-2xl py-5 items-center"
          onPress={() => navigation.navigate("MainTabs", { screen: "Home" })}
          activeOpacity={0.8}
        >
          <Text className="text-green-500 text-lg font-bold">
            Explore as Guest
          </Text>
        </TouchableOpacity>
      </View>
    </SafeAreaView>
  );
}

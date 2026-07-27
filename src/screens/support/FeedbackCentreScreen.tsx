import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";

// Mirrors Help & Support's structure (a hub with clear next actions) exactly
// — Feedback/Suggestions/Ideas already flow through the same real
// support_tickets pipeline (ticket_type: "Feedback & Suggestions"), just
// through a dedicated, simpler entry point than the general Contact Support
// form. No new backend, no new tables — see SubmitFeedbackScreen/
// MyFeedbackScreen for the real POST /support/tickets and GET
// /support/tickets calls this reuses verbatim.
export function FeedbackCentreScreen({ navigation }: RootStackScreenProps<"FeedbackCentre">) {
  const { tokens } = useTheme();

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <View className="flex-row items-start justify-between px-5 pt-4 pb-2">
          <View className="flex-1">
            <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8} className="mb-4">
              <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
            </TouchableOpacity>
            <Text style={[typography.display, { fontSize: 28, lineHeight: 32, color: tokens.primaryDark }]}>
              Feedback Centre
            </Text>
            <Text style={[typography.body, { marginTop: 4, color: tokens.textSecondary }]}>
              Tell us what's working, and what isn't
            </Text>
          </View>
          <View className="w-14 h-14 rounded-full items-center justify-center mt-8" style={{ backgroundColor: tokens.card }}>
            <Ionicons name="chatbubble-ellipses-outline" size={28} color={tokens.primary} />
          </View>
        </View>

        <View className="px-5 mt-6">
          <Text style={[typography.smallLabel, { marginBottom: 12, letterSpacing: 1.5, color: tokens.textSecondary }]}>
            SHARE YOUR THOUGHTS
          </Text>
          <View className="flex-row gap-3">
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => navigation.navigate("SubmitFeedback")}
              className="flex-1 p-5 rounded-2xl"
              style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
            >
              <View className="w-10 h-10 rounded-xl items-center justify-center mb-3" style={{ backgroundColor: tokens.card }}>
                <Ionicons name="add" size={22} color={tokens.primary} />
              </View>
              <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                Submit Feedback
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                Feedback, a suggestion, or an idea
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => navigation.navigate("MyFeedback")}
              className="flex-1 p-5 rounded-2xl"
              style={{ backgroundColor: tokens.surface, borderWidth: 1, borderColor: tokens.border }}
            >
              <View className="w-10 h-10 rounded-xl items-center justify-center mb-3" style={{ backgroundColor: "#EDE9FE" }}>
                <Ionicons name="albums-outline" size={22} color="#7C3AED" />
              </View>
              <Text style={[typography.cardTitle, { fontSize: 15, color: tokens.textPrimary }]}>
                My Feedback
              </Text>
              <Text style={[typography.secondaryBody, { marginTop: 2, color: tokens.textSecondary }]}>
                View status &amp; updates
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        <View
          className="mx-5 mt-6 p-5 rounded-2xl"
          style={{ backgroundColor: tokens.card }}
        >
          <Text style={[typography.cardTitle, { color: tokens.primaryDark }]}>
            Every submission reaches our team
          </Text>
          <Text style={[typography.secondaryBody, { fontSize: 14, marginTop: 4, color: tokens.textPrimary }]}>
            Feedback flows through the same support pipeline as help requests — you'll see status updates and replies right here in My Feedback.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

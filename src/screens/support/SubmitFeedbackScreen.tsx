import { useState } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  ScrollView,
  TextInput,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { apiRequest, ApiError } from "../../lib/apiClient";

const FEEDBACK_TOPIC = "Feedback & Suggestions";

type FeedbackType = { key: string; issue: string; icon: keyof typeof Ionicons.glyphMap; label: string; hint: string };

// "issue" values reuse the real POST /support/tickets pipeline exactly —
// ticket_type/issue are free-text on the backend (no enum/CHECK constraint),
// so "New idea" is a genuine, safe addition to the existing "Feature
// request"/"General feedback" set, not a new backend concept.
const FEEDBACK_TYPES: FeedbackType[] = [
  { key: "feedback", issue: "General feedback", icon: "chatbubble-outline", label: "Feedback", hint: "Something you liked or didn't" },
  { key: "suggestion", issue: "Feature request", icon: "bulb-outline", label: "Suggestion", hint: "A way we could do something better" },
  { key: "idea", issue: "New idea", icon: "sparkles-outline", label: "Idea", hint: "Something new we haven't built yet" },
];

export function SubmitFeedbackScreen({ navigation }: RootStackScreenProps<"SubmitFeedback">) {
  const { tokens } = useTheme();
  const [selectedType, setSelectedType] = useState<FeedbackType>(FEEDBACK_TYPES[0]);
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  async function handleSubmit() {
    if (!description.trim()) {
      Alert.alert("Required", "Please describe your feedback before submitting.");
      return;
    }
    setSubmitting(true);
    try {
      await apiRequest("/support/tickets", {
        method: "POST",
        body: {
          topic: FEEDBACK_TOPIC,
          issue: selectedType.issue,
          description: description.trim(),
        },
      });
      Alert.alert(
        "Feedback Submitted",
        "Thank you — our team reviews every submission. You can track it in My Feedback.",
        [{ text: "OK", onPress: () => navigation.navigate("MyFeedback") }]
      );
    } catch (err) {
      const message = err instanceof ApiError ? err.message : "Couldn't submit right now. Check your connection and try again.";
      Alert.alert("Submission failed", message);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <KeyboardAvoidingView className="flex-1" behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View className="flex-row items-center px-5 pt-2 pb-4">
          <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
            <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
          </TouchableOpacity>
        </View>

        <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          <View className="px-5">
            <Text style={[typography.display, { fontSize: 28, lineHeight: 32, color: tokens.primaryDark }]}>
              Submit Feedback
            </Text>
            <Text style={[typography.body, { marginTop: 4, marginBottom: 20, color: tokens.textSecondary }]}>
              We read everything — tell us what's on your mind
            </Text>

            <Text style={[typography.cardTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
              What kind of feedback is this?
            </Text>
            <View className="flex-row gap-3 mb-6">
              {FEEDBACK_TYPES.map((type) => {
                const isSelected = selectedType.key === type.key;
                return (
                  <TouchableOpacity
                    key={type.key}
                    activeOpacity={0.7}
                    onPress={() => setSelectedType(type)}
                    className="flex-1 items-center py-4 rounded-2xl"
                    style={{
                      borderWidth: 2,
                      backgroundColor: isSelected ? tokens.card : tokens.surface,
                      borderColor: isSelected ? tokens.primary : tokens.border,
                    }}
                  >
                    <Ionicons name={type.icon} size={24} color={isSelected ? tokens.primary : tokens.textSecondary} />
                    <Text style={[typography.smallLabel, { fontSize: 13, marginTop: 8, color: isSelected ? tokens.primaryDark : tokens.textSecondary }]}>
                      {type.label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text style={[typography.secondaryBody, { marginTop: -12, marginBottom: 20, color: tokens.textSecondary }]}>
              {selectedType.hint}
            </Text>

            <Text style={[typography.cardTitle, { marginBottom: 12, color: tokens.textPrimary }]}>
              Tell us more
            </Text>
            <View className="rounded-2xl px-4 pt-4 pb-3" style={{ borderWidth: 1.5, borderColor: tokens.border, backgroundColor: tokens.surface }}>
              <TextInput
                multiline
                numberOfLines={5}
                placeholder="Share as much detail as you'd like..."
                placeholderTextColor={tokens.textSecondary}
                value={description}
                onChangeText={(t) => t.length <= 500 && setDescription(t)}
                style={[typography.body, { color: tokens.textPrimary, minHeight: 100, textAlignVertical: "top" }]}
              />
              <Text style={[typography.caption, { textAlign: "right", marginTop: 8, color: tokens.textSecondary }]}>
                {description.length}/500
              </Text>
            </View>

            <TouchableOpacity
              activeOpacity={0.8}
              onPress={handleSubmit}
              disabled={submitting}
              className="py-4 rounded-full items-center mt-8 mb-3"
              style={{ backgroundColor: tokens.primary, opacity: submitting ? 0.7 : 1 }}
            >
              {submitting ? (
                <ActivityIndicator color={tokens.onPrimary} />
              ) : (
                <Text style={[typography.button, { fontSize: 17, color: tokens.onPrimary }]}>Submit</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

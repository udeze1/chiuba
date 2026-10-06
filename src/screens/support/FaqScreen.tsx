import { useState } from "react";
import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../../navigation/types";
import { useTheme } from "../../theme/ThemeProvider";
import { typography } from "../../theme/typography";
import { FAQ_SECTIONS } from "../../content/faq";

export function FaqScreen({ navigation }: RootStackScreenProps<"Faq">) {
  const { tokens } = useTheme();
  const [openId, setOpenId] = useState<string | null>(null);

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <ScrollView className="flex-1" showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>
        <View className="px-5 pt-4 pb-2">
          <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8} className="mb-4" accessibilityLabel="Go back">
            <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
          </TouchableOpacity>
          <Text style={[typography.display, { fontSize: 28, lineHeight: 32, color: tokens.primaryDark }]}>FAQs</Text>
          <Text style={[typography.body, { marginTop: 4, color: tokens.textSecondary }]}>Quick answers to common questions</Text>
        </View>

        {FAQ_SECTIONS.map((section) => (
          <View key={section.title} className="px-5 mt-6">
            <Text style={[typography.smallLabel, { marginBottom: 12, letterSpacing: 1.5, color: tokens.textSecondary }]}>{section.title}</Text>
            {section.items.map((item) => {
              const open = openId === item.id;
              return (
                <TouchableOpacity
                  key={item.id}
                  activeOpacity={0.8}
                  onPress={() => setOpenId(open ? null : item.id)}
                  accessibilityRole="button"
                  accessibilityState={{ expanded: open }}
                  className="px-4 py-4 mb-3 rounded-2xl"
                  style={{
                    backgroundColor: open ? tokens.card : tokens.surface,
                    borderWidth: 1,
                    borderColor: open ? tokens.primary : tokens.border,
                  }}
                >
                  <View className="flex-row items-center">
                    <Text style={[typography.cardTitle, { flex: 1, fontSize: 15, color: tokens.textPrimary, marginRight: 12 }]}>{item.question}</Text>
                    <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={tokens.textSecondary} />
                  </View>
                  {open && (
                    <Text style={[typography.body, { marginTop: 10, color: tokens.textSecondary }]}>{item.answer}</Text>
                  )}
                </TouchableOpacity>
              );
            })}
          </View>
        ))}

        <View className="mx-5 mt-6 p-5 rounded-2xl" style={{ backgroundColor: tokens.card }}>
          <Text style={[typography.sectionTitle, { color: tokens.primaryDark }]}>Didn't find your answer?</Text>
          <Text style={[typography.secondaryBody, { marginTop: 4, color: tokens.textPrimary }]}>Message our support team and we'll help.</Text>
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => navigation.navigate("ContactSupport", {})}
            className="flex-row items-center justify-center mt-4 py-4 rounded-full"
            style={{ backgroundColor: tokens.primary }}
          >
            <Ionicons name="chatbubble-outline" size={18} color={tokens.onPrimary} />
            <Text style={[typography.button, { marginLeft: 8, color: tokens.onPrimary }]}>Message Support</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

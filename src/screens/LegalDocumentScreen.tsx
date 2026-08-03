import { View, Text, TouchableOpacity, ScrollView } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { LEGAL_DOCUMENTS } from "../content/legal";
import { LegalMarkdownBody } from "../components/legal/LegalMarkdownBody";

export function LegalDocumentScreen({
  navigation,
  route,
}: RootStackScreenProps<"LegalDocument">) {
  const { tokens } = useTheme();
  const { doc } = route.params;
  const document = LEGAL_DOCUMENTS[doc];

  return (
    <SafeAreaView className="flex-1" style={{ backgroundColor: tokens.background }}>
      <View
        className="px-5 pt-2 pb-3 flex-row items-center"
        style={{ backgroundColor: tokens.surface, borderBottomWidth: 1, borderBottomColor: tokens.border }}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} activeOpacity={0.7} hitSlop={8}>
          <Ionicons name="arrow-back" size={24} color={tokens.textPrimary} />
        </TouchableOpacity>
        <Text
          numberOfLines={1}
          style={[typography.screenTitle, { color: tokens.primaryDark, marginLeft: 16, flex: 1 }]}
        >
          {document.title}
        </Text>
      </View>

      <ScrollView
        className="flex-1"
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ padding: 20, paddingBottom: 48 }}
      >
        <LegalMarkdownBody content={document.content} />
      </ScrollView>
    </SafeAreaView>
  );
}

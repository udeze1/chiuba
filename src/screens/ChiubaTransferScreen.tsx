import { View, Text, TouchableOpacity, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { ChiubaTransferForm } from "../components/transfer/ChiubaTransferForm";
import type { RootStackScreenProps } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { spacing } from "../theme/spacing";

// A dedicated, standalone Chiuba Transfer screen — no tab switcher, no
// "To Other Bank" toggle. All transfer logic lives, unchanged, in
// ChiubaTransferForm; this file owns only its own real "ChiubaTransfer"
// route (so every existing navigation.navigate("ChiubaTransfer", {...})
// call site elsewhere in the app — QuickActions, BalanceCard,
// RecipientsScreen, TransactionDetailsScreen — keeps working unchanged)
// plus the header/wrapper. Rendering ChiubaTransferForm without
// activeTab/onSwitchTab props means it renders no TransferTypeTabs at all —
// the tabbed experience lives only on the Other Bank Transfer screen
// (TransferScreen.tsx), reached from there, never from here.
export function ChiubaTransferScreen({ navigation, route }: RootStackScreenProps<"ChiubaTransfer">) {
  const { tokens } = useTheme();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header */}
        <View style={{ backgroundColor: tokens.background, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <TouchableOpacity onPress={() => navigation.goBack()} style={{ height: 44, width: 44, alignItems: "center", justifyContent: "center", marginLeft: -10 }} hitSlop={8}>
              <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
            </TouchableOpacity>
            <Text style={[typography.screenTitle, { fontSize: 24, fontWeight: "700", color: tokens.primaryDark, marginLeft: spacing.sm }]}>Chiuba Transfer</Text>
          </View>
        </View>

        <ChiubaTransferForm
          navigation={navigation}
          initialSelectedRecipient={route.params?.selectedRecipient}
          onConsumedInitialSelectedRecipient={() => navigation.setParams({ selectedRecipient: undefined })}
        />
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

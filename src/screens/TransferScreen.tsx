import { View, Text, TouchableOpacity, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import type { NativeStackNavigationProp } from "@react-navigation/native-stack";
import { ChiubaTransferForm } from "../components/transfer/ChiubaTransferForm";
import { OtherBankTransferForm } from "../components/transfer/OtherBankTransferForm";
import type { RootStackParamList } from "../navigation/types";
import { useTheme } from "../theme/ThemeProvider";
import { typography } from "../theme/typography";
import { spacing } from "../theme/spacing";

type ChiubaSelectedRecipient = { name?: string; accountNumber: string };
type OtherBankSelectedRecipient = { name: string; bank: string; accountNumber: string };

type Props = {
  initialTab: "chiuba" | "other-bank";
  navigation: NativeStackNavigationProp<RootStackParamList>;
  chiubaSelectedRecipient?: ChiubaSelectedRecipient;
  onConsumedChiubaSelectedRecipient?: () => void;
  otherBankSelectedRecipient?: OtherBankSelectedRecipient;
  onConsumedOtherBankSelectedRecipient?: () => void;
};

// Hosts both transfer forms on one screen with a segmented-control tab
// switch (TransferTypeTabs — unchanged, its sliding green-indicator
// animation already existed) instead of navigating to a second screen:
// switching tabs now just swaps which form is mounted, in place. Both
// routes ("ChiubaTransfer" and "OtherBankTransfer") still exist and still
// work exactly as before for every existing navigation.navigate() call
// site elsewhere in the app (QuickActions, BalanceCard, RecipientsScreen,
// TransactionDetailsScreen) — their thin screen wrappers (ChiubaTransferScreen.tsx /
// OtherBankTransferScreen.tsx) each still own their real, correctly-typed
// route and just tell this shared host which tab to start on and which
// selectedRecipient (if any) belongs to that specific route.
export function TransferScreen({
  initialTab,
  navigation,
  chiubaSelectedRecipient,
  onConsumedChiubaSelectedRecipient,
  otherBankSelectedRecipient,
  onConsumedOtherBankSelectedRecipient,
}: Props) {
  const { tokens } = useTheme();
  const [activeTab, setActiveTab] = useState<"chiuba" | "other-bank">(initialTab);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: tokens.background }} edges={["top"]}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
      >
        {/* Header — title reflects whichever tab is active, matching each
            original screen's own title text. */}
        <View style={{ backgroundColor: tokens.background, paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12 }}>
          <View style={{ flexDirection: "row", alignItems: "center" }}>
            <TouchableOpacity onPress={() => navigation.goBack()} style={{ height: 44, width: 44, alignItems: "center", justifyContent: "center", marginLeft: -10 }} hitSlop={8}>
              <Ionicons name="arrow-back" size={26} color={tokens.textPrimary} />
            </TouchableOpacity>
            <Text style={[typography.screenTitle, { fontSize: 24, fontWeight: "700", color: tokens.primaryDark, marginLeft: spacing.sm }]}>
              {activeTab === "chiuba" ? "Chiuba Transfer" : "Other Bank Transfer"}
            </Text>
          </View>
        </View>

        {activeTab === "chiuba" ? (
          <ChiubaTransferForm
            navigation={navigation}
            activeTab={activeTab}
            onSwitchTab={setActiveTab}
            initialSelectedRecipient={chiubaSelectedRecipient}
            onConsumedInitialSelectedRecipient={onConsumedChiubaSelectedRecipient}
          />
        ) : (
          <OtherBankTransferForm
            navigation={navigation}
            activeTab={activeTab}
            onSwitchTab={setActiveTab}
            initialSelectedRecipient={otherBankSelectedRecipient}
            onConsumedInitialSelectedRecipient={onConsumedOtherBankSelectedRecipient}
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

import { TransferScreen } from "./TransferScreen";
import type { RootStackScreenProps } from "../navigation/types";

// Thin wrapper — keeps the real, correctly-typed "OtherBankTransfer" route
// (so every existing navigation.navigate("OtherBankTransfer", {...}) call
// site elsewhere in the app — QuickActions, RecipientsScreen — keeps
// working completely unchanged) while delegating the actual UI to the
// shared TransferScreen host, which now renders both transfer forms as
// in-place tabs instead of two separate screens. All transfer logic lives
// in OtherBankTransferForm, untouched.
export function OtherBankTransferScreen({ navigation, route }: RootStackScreenProps<"OtherBankTransfer">) {
  return (
    <TransferScreen
      initialTab="other-bank"
      navigation={navigation}
      otherBankSelectedRecipient={route.params?.selectedRecipient}
      onConsumedOtherBankSelectedRecipient={() => navigation.setParams({ selectedRecipient: undefined })}
    />
  );
}

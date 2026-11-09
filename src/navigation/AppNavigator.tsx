import { createNativeStackNavigator } from "@react-navigation/native-stack";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { Ionicons } from "@expo/vector-icons";
import { View, Text } from "react-native";
import { useTheme } from "../theme/ThemeProvider";

import { HomeScreen } from "../screens/HomeScreen";
import { ActivityScreen } from "../screens/ActivityScreen";
import { ProfileScreen } from "../screens/ProfileScreen";
import { OtherBankTransferScreen } from "../screens/OtherBankTransferScreen";
import { ChiubaTransferScreen } from "../screens/ChiubaTransferScreen";
import { RecipientsScreen } from "../screens/RecipientsScreen";
import { TransferReviewScreen } from "../screens/TransferReviewScreen";
import { TransferSuccessScreen } from "../screens/TransferSuccessScreen";
import { LegalDocumentScreen } from "../screens/LegalDocumentScreen";
import { WelcomeScreen } from "../screens/onboarding/WelcomeScreen";
import { LoginScreen } from "../screens/onboarding/LoginScreen";
import { LoginHelpScreen } from "../screens/onboarding/LoginHelpScreen";
import { GetStartedScreen } from "../screens/onboarding/GetStartedScreen";
import { VerifyNumberScreen } from "../screens/onboarding/VerifyNumberScreen";
import { VerifyIdentityScreen } from "../screens/onboarding/VerifyIdentityScreen";
import { LivenessCheckScreen } from "../screens/onboarding/LivenessCheckScreen";
import { CreatePinScreen } from "../screens/onboarding/CreatePinScreen";
import { EnterPinScreen } from "../screens/onboarding/EnterPinScreen";
import { LostNumberScreen } from "../screens/onboarding/LostNumberScreen";
import { UpgradePinScreen } from "../screens/onboarding/UpgradePinScreen";
import { SavingPurposeScreen } from "../screens/groupsavings/SavingPurposeScreen";
import { CreateGroupScreen } from "../screens/groupsavings/CreateGroupScreen";
import { HowItWorksScreen } from "../screens/groupsavings/HowItWorksScreen";
import { AvailableGroupsScreen } from "../screens/groupsavings/AvailableGroupsScreen";
import { GroupDetailsScreen } from "../screens/groupsavings/GroupDetailsScreen";
import { JoinSuccessScreen } from "../screens/groupsavings/JoinSuccessScreen";
import { GroupDashboardScreen } from "../screens/groupsavings/GroupDashboardScreen";
import { GroupLeaderDashboardScreen } from "../screens/groupsavings/GroupLeaderDashboardScreen";
import { GroupSettingsScreen } from "../screens/groupsavings/GroupSettingsScreen";
import { GroupInvitesScreen } from "../screens/groupsavings/GroupInvitesScreen";
import { EmergencyFundScreen } from "../screens/groupsavings/EmergencyFundScreen";
import { AddMoneyGroupScreen } from "../screens/groupsavings/AddMoneyGroupScreen";
import { NotificationInboxScreen } from "../screens/NotificationInboxScreen";
import { ReceiptScreen } from "../screens/ReceiptScreen";
import { TransactionDetailsScreen } from "../screens/TransactionDetailsScreen";
import { DownloadStatementScreen } from "../screens/DownloadStatementScreen";
import { AirtimeScreen } from "../screens/bills/AirtimeScreen";
import { ScheduleAirtimeScreen } from "../screens/bills/ScheduleAirtimeScreen";
import { DataScreen } from "../screens/bills/DataScreen";
import { TvScreen } from "../screens/bills/TvScreen";
import { BillsScreen } from "../screens/bills/BillsScreen";
import { BettingScreen } from "../screens/bills/BettingScreen";
import { ElectricityScreen } from "../screens/bills/ElectricityScreen";
import { PaymentSuccessScreen } from "../screens/bills/PaymentSuccessScreen";
import { PersonalProfileScreen } from "../screens/PersonalProfileScreen";
import { ReferralScreen } from "../screens/ReferralScreen";
import { BvnNinScreen } from "../screens/account/BvnNinScreen";
import { ChangePhoneScreen } from "../screens/account/ChangePhoneScreen";
import { ChangeEmailScreen } from "../screens/account/ChangeEmailScreen";
import { EditProfileScreen } from "../screens/account/EditProfileScreen";
import { LinkedAccountsScreen } from "../screens/account/LinkedAccountsScreen";
import { SecurityScreen } from "../screens/account/SecurityScreen";
import { DeleteAccountScreen } from "../screens/account/DeleteAccountScreen";
import { AccountLimitsScreen } from "../screens/account/AccountLimitsScreen";
import { AddMoneyScreen } from "../screens/AddMoneyScreen";
import { BankTransferScreen } from "../screens/BankTransferScreen";
import { ChangePinScreen } from "../screens/account/ChangePinScreen";
import { NotificationsScreen } from "../screens/account/NotificationsScreen";
import { HelpSupportScreen } from "../screens/support/HelpSupportScreen";
import { FaqScreen } from "../screens/support/FaqScreen";
import { FeedbackCentreScreen } from "../screens/support/FeedbackCentreScreen";
import { SubmitFeedbackScreen } from "../screens/support/SubmitFeedbackScreen";
import { MyFeedbackScreen } from "../screens/support/MyFeedbackScreen";
import { ContactSupportScreen } from "../screens/support/ContactSupportScreen";
import { MyTicketsScreen } from "../screens/support/MyTicketsScreen";
import { TicketDetailScreen } from "../screens/support/TicketDetailScreen";
import { ThemeScreen } from "../screens/account/ThemeScreen";
import { AppearanceScreen } from "../screens/account/AppearanceScreen";

import type { RootStackParamList, TabParamList } from "./types";

const Tab = createBottomTabNavigator<TabParamList>();
const Stack = createNativeStackNavigator<RootStackParamList>();

function TabIcon({
  name,
  focused,
  label,
}: {
  name: keyof typeof Ionicons.glyphMap;
  focused: boolean;
  label: string;
}) {
  const { tokens } = useTheme();
  return (
    <View className="items-center pt-2">
      <Ionicons name={name} size={24} color={focused ? tokens.primary : tokens.disabled} />
      <Text
        numberOfLines={1}
        className="text-xs mt-1.5"
        style={{
          width: 60,
          textAlign: "center",
          color: focused ? tokens.primaryDark : tokens.textSecondary,
          fontWeight: focused ? "bold" : "normal",
        }}
      >
        {label}
      </Text>
    </View>
  );
}

function MainTabs() {
  const { tokens } = useTheme();
  return (
    <Tab.Navigator
      screenOptions={{
        headerShown: false,
        tabBarShowLabel: false,
        tabBarStyle: {
          backgroundColor: tokens.surface,
          borderTopWidth: 1,
          borderTopColor: tokens.border,
          height: 80,
          paddingBottom: 12,
          elevation: 0,
          shadowOpacity: 0,
        },
      }}
    >
      <Tab.Screen
        name="Home"
        component={HomeScreen}
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon
              name={focused ? "home" : "home-outline"}
              focused={focused}
              label="Home"
            />
          ),
        }}
      />
      <Tab.Screen
        name="Activity"
        component={ActivityScreen}
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon
              name={focused ? "receipt" : "receipt-outline"}
              focused={focused}
              label="Activity"
            />
          ),
        }}
      />
      <Tab.Screen
        name="Profile"
        component={ProfileScreen}
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon
              name={focused ? "person" : "person-outline"}
              focused={focused}
              label="Profile"
            />
          ),
        }}
      />
    </Tab.Navigator>
  );
}

export function AppNavigator({
  initialRouteName,
  initialPhoneNumber,
}: {
  initialRouteName?: keyof RootStackParamList;
  initialPhoneNumber?: string;
}) {
  return (
    <Stack.Navigator screenOptions={{ headerShown: false }} initialRouteName={initialRouteName ?? "Welcome"}>
      <Stack.Screen name="Welcome" component={WelcomeScreen} />
      <Stack.Screen
        name="LegalDocument"
        component={LegalDocumentScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Login"
        component={LoginScreen}
        options={{ animation: "fade" }}
      />
      <Stack.Screen
        name="LoginHelp"
        component={LoginHelpScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="GetStarted"
        component={GetStartedScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="VerifyNumber"
        component={VerifyNumberScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="VerifyIdentity"
        component={VerifyIdentityScreen}
        options={{ animation: "slide_from_right" }}
        initialParams={initialPhoneNumber ? { phoneNumber: initialPhoneNumber } : undefined}
      />
      <Stack.Screen
        name="LivenessCheck"
        component={LivenessCheckScreen}
        options={{ animation: "slide_from_right" }}
        initialParams={initialPhoneNumber ? { phoneNumber: initialPhoneNumber } : undefined}
      />
      <Stack.Screen
        name="CreatePin"
        component={CreatePinScreen}
        options={{ animation: "slide_from_right" }}
        initialParams={initialPhoneNumber ? { phoneNumber: initialPhoneNumber } : undefined}
      />
      <Stack.Screen name="EnterPin" component={EnterPinScreen} options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="LostNumber" component={LostNumberScreen} options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="UpgradePin" component={UpgradePinScreen} options={{ animation: "slide_from_right" }} />
      <Stack.Screen name="MainTabs" component={MainTabs} />
      <Stack.Screen
        name="OtherBankTransfer"
        component={OtherBankTransferScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="ChiubaTransfer"
        component={ChiubaTransferScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Recipients"
        component={RecipientsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="TransferReview"
        component={TransferReviewScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="TransferSuccess"
        component={TransferSuccessScreen}
        options={{ animation: "fade", gestureEnabled: false }}
      />
      <Stack.Screen
        name="SavingPurpose"
        component={SavingPurposeScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="HowItWorks"
        component={HowItWorksScreen}
        options={{ animation: "slide_from_right", fullScreenGestureEnabled: false }}
      />
      <Stack.Screen
        name="CreateGroup"
        component={CreateGroupScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="AvailableGroups"
        component={AvailableGroupsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="GroupDetails"
        component={GroupDetailsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="JoinSuccess"
        component={JoinSuccessScreen}
        options={{ animation: "fade", gestureEnabled: false }}
      />
      <Stack.Screen
        name="GroupDashboard"
        component={GroupDashboardScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="GroupLeaderDashboard"
        component={GroupLeaderDashboardScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="GroupSettings"
        component={GroupSettingsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="GroupInvites"
        component={GroupInvitesScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="EmergencyFund"
        component={EmergencyFundScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="AddMoneyGroup"
        component={AddMoneyGroupScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="NotificationInbox"
        component={NotificationInboxScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Receipt"
        component={ReceiptScreen}
        options={{ animation: "slide_from_bottom" }}
      />
      <Stack.Screen
        name="TransactionDetails"
        component={TransactionDetailsScreen}
        options={{ animation: "slide_from_bottom" }}
      />
      <Stack.Screen
        name="DownloadStatement"
        component={DownloadStatementScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Airtime"
        component={AirtimeScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="ScheduleAirtime"
        component={ScheduleAirtimeScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Data"
        component={DataScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Tv"
        component={TvScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Bills"
        component={BillsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Betting"
        component={BettingScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Electricity"
        component={ElectricityScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="PaymentSuccess"
        component={PaymentSuccessScreen}
        options={{ animation: "fade", gestureEnabled: false }}
      />
      <Stack.Screen
        name="PersonalProfile"
        component={PersonalProfileScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Referral"
        component={ReferralScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="BvnNin"
        component={BvnNinScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="ChangePhone"
        component={ChangePhoneScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="ChangeEmail"
        component={ChangeEmailScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="EditProfile"
        component={EditProfileScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="LinkedAccounts"
        component={LinkedAccountsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Security"
        component={SecurityScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="DeleteAccount"
        component={DeleteAccountScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="AccountLimits"
        component={AccountLimitsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="AddMoney"
        component={AddMoneyScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="BankTransfer"
        component={BankTransferScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="ChangePin"
        component={ChangePinScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Notifications"
        component={NotificationsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="HelpSupport"
        component={HelpSupportScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="Faq"
        component={FaqScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="ContactSupport"
        component={ContactSupportScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="MyTickets"
        component={MyTicketsScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="TicketDetail"
        component={TicketDetailScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="FeedbackCentre"
        component={FeedbackCentreScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="SubmitFeedback"
        component={SubmitFeedbackScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="MyFeedback"
        component={MyFeedbackScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="ThemeSettings"
        component={ThemeScreen}
        options={{ animation: "slide_from_right" }}
      />
      <Stack.Screen
        name="AppearanceSettings"
        component={AppearanceScreen}
        options={{ animation: "slide_from_right" }}
      />
    </Stack.Navigator>
  );
}

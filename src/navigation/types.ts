import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import type { BottomTabScreenProps } from "@react-navigation/bottom-tabs";
import type { CompositeScreenProps, NavigatorScreenParams } from "@react-navigation/native";
import type { LegalDocKey } from "../content/legal";

export type StatementCategoryKey =
  | "all" | "transfers" | "group_savings" | "bills_utilities" | "airtime_data"
  | "deposits" | "withdrawals" | "interest" | "charges_fees";

export type StatementStatusKey = "all" | "successful" | "pending" | "failed" | "reversed";

export type TabParamList = {
  Home: undefined;
  Activity: { initialFilter?: StatementCategoryKey } | undefined;
  Profile: undefined;
};

export type RootStackParamList = {
  Welcome: undefined;
  // biometricRequest: a changing value (Date.now()) the Help screen passes back
  // to ask Login to start Face ID / fingerprint straight away.
  Login: { biometricRequest?: number } | undefined;
  LoginHelp: undefined;
  LegalDocument: { doc: LegalDocKey };
  /** mode "login": the same phone-and-code front door, worded for an existing customer on this phone. Same backend flow. */
  GetStarted: { mode?: "signup" | "login" } | undefined;
  VerifyNumber: { phoneNumber: string };
  VerifyIdentity: { phoneNumber: string };
  LivenessCheck: { phoneNumber: string };
  CreatePin: { phoneNumber: string };
  MainTabs: NavigatorScreenParams<TabParamList>;
  OtherBankTransfer: { selectedRecipient?: { name: string; bank: string; accountNumber: string } };
  ChiubaTransfer: { selectedRecipient?: { name?: string; accountNumber: string } };
  Recipients: { type: "chiuba" } | { type: "other-bank" };
  TransferReview: {
    type: "other-bank" | "chiuba";
    bankName?: string;
    bankCode?: string;
    accountNumber: string;
    accountName: string;
    amount: string;
    narration?: string;
  };
  TransferSuccess: {
    type: "other-bank" | "chiuba";
    accountName: string;
    amount: string;
    reference: string;
  };
  SavingPurpose: undefined;
  CreateGroup: undefined;
  HowItWorks: { purpose: "business" | "goal" };
  AvailableGroups: undefined;
  GroupDetails: { groupId: string };
  JoinSuccess: {
    groupId: string;
    groupName: string;
  };
  GroupDashboard: { groupId: string };
  GroupLeaderDashboard: { groupId: string };
  GroupSettings: { groupId: string };
  GroupInvites: undefined;
  EmergencyFund: { groupId: string };
  AddMoneyGroup: undefined;
  NotificationInbox: undefined;
  Receipt: {
    transactionType: string;
    amount: string;
    isCredit: boolean;
    status: "successful" | "failed" | "pending";
    iconName: string;
    iconBg: string;
    iconColor: string;
    fields: Array<{ label: string; value: string; valueColor?: string }>;
    reference: string;
    timestamp: string;
  };
  DownloadStatement: undefined;
  TransactionDetails: {
    transactionId: string;
    reference: string | null;
    amount: number;
    isCredit: boolean;
    status: StatementStatusKey;
    category: StatementCategoryKey;
    description: string;
    counterparty: string | null;
    feeAmount: number;
    channel: string;
    balanceAfter: number | null;
    createdAt: string;
  };
  Airtime: undefined;
  Data: undefined;
  Tv: undefined;
  Bills: undefined;
  Betting: undefined;
  PersonalProfile: undefined;
  Referral: undefined;
  AccountLimits: undefined;
  AddMoney: undefined;
  BankTransfer: undefined;
  BvnNin: undefined;
  ChangePhone: undefined;
  ChangeEmail: undefined;
  EditProfile: undefined;
  LinkedAccounts: undefined;
  Security: undefined;
  DeleteAccount: undefined;
  ChangePin: undefined;
  Notifications: undefined;
  HelpSupport: undefined;
  Faq: undefined;
  ContactSupport: { topic?: string };
  MyTickets: undefined;
  TicketDetail: { ticketId: string };
  FeedbackCentre: undefined;
  SubmitFeedback: undefined;
  MyFeedback: undefined;
  ThemeSettings: undefined;
  AppearanceSettings: undefined;
  PaymentSuccess: {
    serviceName: string;
    serviceType: string;
    recipientLabel: string;
    recipientValue: string;
    amount: number;
    newBalance: number;
    reference: string;
  };
  Electricity: undefined;
};

export type RootStackScreenProps<T extends keyof RootStackParamList> =
  NativeStackScreenProps<RootStackParamList, T>;

export type TabScreenProps<T extends keyof TabParamList> =
  CompositeScreenProps<
    BottomTabScreenProps<TabParamList, T>,
    NativeStackScreenProps<RootStackParamList>
  >;

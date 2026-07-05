export const NIGERIAN_BANKS = [
  { code: "044", name: "Access Bank" },
  { code: "023", name: "Citibank Nigeria" },
  { code: "050", name: "Ecobank Nigeria" },
  { code: "070", name: "Fidelity Bank" },
  { code: "011", name: "First Bank of Nigeria" },
  { code: "214", name: "First City Monument Bank" },
  { code: "058", name: "Guaranty Trust Bank" },
  { code: "030", name: "Heritage Bank" },
  { code: "301", name: "Jaiz Bank" },
  { code: "082", name: "Keystone Bank" },
  { code: "526", name: "Parallex Bank" },
  { code: "076", name: "Polaris Bank" },
  { code: "101", name: "Providus Bank" },
  { code: "221", name: "Stanbic IBTC Bank" },
  { code: "068", name: "Standard Chartered Bank" },
  { code: "232", name: "Sterling Bank" },
  { code: "100", name: "SunTrust Bank" },
  { code: "032", name: "Union Bank of Nigeria" },
  { code: "033", name: "United Bank for Africa" },
  { code: "215", name: "Unity Bank" },
  { code: "035", name: "Wema Bank" },
  { code: "057", name: "Zenith Bank" },
  { code: "999", name: "OPay" },
  { code: "998", name: "PalmPay" },
  { code: "997", name: "Kuda Bank" },
  { code: "996", name: "Moniepoint" },
];

export const MOCK_ACCOUNT_NAMES: Record<string, string> = {
  "2592035969": "Chibueze Udeze",
  "6100195250": "Shoppers Pharmaceutical",
  "8125414197": "Abubakar Isah",
  "0123456789": "Adaeze Okonkwo",
  "1234567890": "Ifeanyi Okoro",
  "2345678901": "Mary Uchenna",
  "3456789012": "Emeka Okafor",
  "4567890123": "Ada Nwosu",
  "5678901234": "Chioma Eze",
  "6789012345": "Obiora Nnamdi",
  "7890123456": "Grace Amadi",
};

export const MOCK_CHIUBA_USERS: Record<string, string> = {
  "08012345678": "John Chidi",
  "08098765432": "Ifeanyi Okoro",
  "07012345678": "Mary Uchenna",
  "09012345678": "Emeka Okafor",
  "08112345678": "Ada Nwosu",
  chioma_eze: "Chioma Eze",
  obiora123: "Obiora Nnamdi",
  grace_amadi: "Grace Amadi",
};

export type RecentRecipient = {
  id: string;
  name: string;
  bank: string;
  accountNumber: string;
  avatar?: string;
};

export type ChiubaRecipient = {
  id: string;
  name: string;
  identifier: string; // phone number or username (without @)
  frequency: number;
};

export const CHIUBA_RECENT_RECIPIENTS: ChiubaRecipient[] = [
  { id: "c1", name: "Chioma Eze", identifier: "chioma_eze", frequency: 8 },
  { id: "c2", name: "John Chidi", identifier: "08012345678", frequency: 5 },
  { id: "c3", name: "Obiora Nnamdi", identifier: "obiora123", frequency: 3 },
  { id: "c4", name: "Mary Uchenna", identifier: "07012345678", frequency: 2 },
];

export const RECENT_RECIPIENTS: RecentRecipient[] = [
  { id: "1", name: "Chibueze Udeze", bank: "Polaris Bank", accountNumber: "2592035969" },
  { id: "2", name: "Shoppers Pharmaceutical", bank: "OPay", accountNumber: "6100195250" },
  { id: "3", name: "Abubakar Isah", bank: "Moniepoint", accountNumber: "8125414197" },
  { id: "4", name: "Adaeze Okonkwo", bank: "Guaranty Trust Bank", accountNumber: "0123456789" },
  { id: "5", name: "Ifeanyi Okoro", bank: "Zenith Bank", accountNumber: "1234567890" },
  { id: "6", name: "Mary Uchenna", bank: "Access Bank", accountNumber: "2345678901" },
];

export type Transaction = {
  id: string;
  title: string;
  subtitle: string;
  amount: string;
  type: "credit" | "debit";
  time: string;
};

export const RECENT_TRANSACTIONS: Transaction[] = [
  {
    id: "1",
    title: "Money Received",
    subtitle: "From John Chidi",
    amount: "50,000.00",
    type: "credit",
    time: "Today, 09:15 AM",
  },
  {
    id: "2",
    title: "Airtime Purchase",
    subtitle: "MTN 0813 **** 123",
    amount: "1,000.00",
    type: "debit",
    time: "Today, 08:45 AM",
  },
  {
    id: "3",
    title: "Transfer Sent",
    subtitle: "To Ada Nwosu",
    amount: "25,000.00",
    type: "debit",
    time: "Yesterday, 03:20 PM",
  },
  {
    id: "4",
    title: "Group Saving",
    subtitle: "Ajo Weekly Contribution",
    amount: "10,000.00",
    type: "debit",
    time: "Yesterday, 10:00 AM",
  },
  {
    id: "5",
    title: "Money Received",
    subtitle: "From Emeka Okafor",
    amount: "120,000.00",
    type: "credit",
    time: "Jun 21, 02:15 PM",
  },
];

export const USER_BALANCE = 245600.0;

export function formatNaira(amount: number): string {
  return "₦" + amount.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// Detect bank from account number prefix — fintech by 1-2 digits, traditional banks by 3-digit sort code
export function detectBankFromAccountNumber(
  accNum: string
): { code: string; name: string } | null {
  if (!accNum) return null;
  const p1 = accNum[0];
  const p2 = accNum.length >= 2 ? accNum.slice(0, 2) : "";
  const p3 = accNum.length >= 3 ? accNum.slice(0, 3) : "";

  if (p1 === "6") return { code: "999", name: "OPay" };
  if (p1 === "7") return { code: "998", name: "PalmPay" };
  if (p1 === "9") return { code: "997", name: "Kuda Bank" };
  if (p2 >= "80" && p2 <= "89") return { code: "996", name: "Moniepoint" };

  if (!p3) return null;
  const nuban: Record<string, { code: string; name: string }> = {
    "011": { code: "011", name: "First Bank of Nigeria" },
    "032": { code: "032", name: "Union Bank of Nigeria" },
    "033": { code: "033", name: "United Bank for Africa" },
    "035": { code: "035", name: "Wema Bank" },
    "044": { code: "044", name: "Access Bank" },
    "050": { code: "050", name: "Ecobank Nigeria" },
    "057": { code: "057", name: "Zenith Bank" },
    "058": { code: "058", name: "Guaranty Trust Bank" },
    "070": { code: "070", name: "Fidelity Bank" },
    "076": { code: "076", name: "Polaris Bank" },
    "082": { code: "082", name: "Keystone Bank" },
    "100": { code: "100", name: "SunTrust Bank" },
    "101": { code: "101", name: "Providus Bank" },
    "214": { code: "214", name: "First City Monument Bank" },
    "215": { code: "215", name: "Unity Bank" },
    "221": { code: "221", name: "Stanbic IBTC Bank" },
    "232": { code: "232", name: "Sterling Bank" },
    "301": { code: "301", name: "Jaiz Bank" },
  };
  return nuban[p3] ?? null;
}

export function generateReference(): string {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let ref = "CHB";
  for (let i = 0; i < 12; i++) {
    ref += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return ref;
}

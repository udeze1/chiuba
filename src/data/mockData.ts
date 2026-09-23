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

export type Transaction = {
  id: string;
  title: string;
  subtitle: string;
  amount: string;
  type: "credit" | "debit";
  time: string;
  // Optional — same vocabulary as StatementStatusKey (minus the "all" filter
  // pseudo-value), inlined here rather than imported so this mock-data file
  // stays self-contained. Undefined for any caller that doesn't have a real
  // status yet; TransactionItem only renders a badge when it's present.
  status?: "successful" | "pending" | "failed" | "reversed";
};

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

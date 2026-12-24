import type { Ionicons } from "@expo/vector-icons";
import type { StatementCategoryKey, StatementStatusKey } from "../navigation/types";

// Category/status presentation is a fixed brand legend (not a theme accent) —
// these values also get baked into static Transaction Details route params,
// which can't re-evaluate against a live theme after navigating away.

export const CATEGORY_FILTERS: { key: StatementCategoryKey; label: string }[] = [
  { key: "all", label: "All Transactions" },
  { key: "transfers", label: "Transfers" },
  { key: "group_savings", label: "Group Savings" },
  { key: "bills_utilities", label: "Bills & Utilities" },
  { key: "airtime_data", label: "Airtime & Data" },
  { key: "deposits", label: "Deposits" },
  { key: "withdrawals", label: "Withdrawals" },
  { key: "interest", label: "Interest" },
  { key: "charges_fees", label: "Charges & Fees" },
];

export const STATUS_FILTERS: { key: StatementStatusKey; label: string }[] = [
  { key: "all", label: "All" },
  { key: "successful", label: "Completed" },   // customer wording (Day 100): keys are the API contract and are unchanged
  { key: "pending", label: "Processing" },
  { key: "failed", label: "Failed" },
  { key: "reversed", label: "Refunded" },
];

type CategoryVisual = { icon: keyof typeof Ionicons.glyphMap; bg: string; color: string; title: string };

export const CATEGORY_VISUAL: Record<Exclude<StatementCategoryKey, "all">, CategoryVisual> = {
  transfers:      { icon: "swap-horizontal-outline", bg: "#FFF3E0", color: "#E65100", title: "Transfer" },
  group_savings:  { icon: "people-outline",           bg: "#EAF9EF", color: "#07B33B", title: "Group Savings" },
  bills_utilities:{ icon: "receipt-outline",          bg: "#FEF9C3", color: "#CA8A04", title: "Bill Payment" },
  airtime_data:   { icon: "phone-portrait-outline",   bg: "#EDE9FE", color: "#7C3AED", title: "Airtime/Data" },
  deposits:       { icon: "arrow-down-outline",       bg: "#EAF9EF", color: "#07B33B", title: "Deposit" },
  withdrawals:    { icon: "arrow-up-outline",         bg: "#FFF3E0", color: "#E65100", title: "Withdrawal" },
  interest:       { icon: "trending-up-outline",      bg: "#EAF9EF", color: "#07B33B", title: "Interest" },
  charges_fees:   { icon: "pricetag-outline",         bg: "#F3F4F6", color: "#6B7280", title: "Charge / Fee" },
};

export function categoryVisual(category: StatementCategoryKey) {
  return CATEGORY_VISUAL[category as Exclude<StatementCategoryKey, "all">] ?? CATEGORY_VISUAL.charges_fees;
}

type StatusVisual = { label: string; icon: keyof typeof Ionicons.glyphMap; tone: "success" | "warning" | "error" | "neutral" };

export const STATUS_VISUAL: Record<StatementStatusKey, StatusVisual> = {
  all:        { label: "All",        icon: "ellipse",        tone: "neutral" },
  successful: { label: "Completed",  icon: "checkmark-circle", tone: "success" },
  pending:    { label: "Processing", icon: "time",            tone: "warning" },
  failed:     { label: "Failed",     icon: "close-circle",    tone: "error" },
  reversed:   { label: "Refunded",   icon: "arrow-undo-circle", tone: "neutral" },
};

export function formatNaira(value: number): string {
  return `₦${value.toLocaleString("en-NG")}`;
}

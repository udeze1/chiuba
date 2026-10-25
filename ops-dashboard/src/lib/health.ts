// Shared rules for showing health scores. A null score means "unknown": it must
// never render as 0 or as a healthy value.

export type HealthDataStatus = {
  hasSnapshot: boolean;
  ageSeconds: number | null;
  stale: boolean;
  unknownComponents: string[];
};

export const UNKNOWN_LABEL = "Unknown";

export const fmtScore = (v: number | null | undefined, suffix = ""): string =>
  v === null || v === undefined ? UNKNOWN_LABEL : `${Math.round(v)}${suffix}`;

export const healthTone = (v: number | null | undefined, stale = false): "default" | "green" | "yellow" | "red" => {
  if (v === null || v === undefined || stale) return "default";
  return v >= 90 ? "green" : v >= 70 ? "yellow" : "red";
};

export const fraudTone = (v: number | null | undefined, stale = false): "default" | "green" | "yellow" | "red" => {
  if (v === null || v === undefined || stale) return "default";
  return v <= 10 ? "green" : v <= 30 ? "yellow" : "red";
};

const LABELS: Record<string, string> = {
  global_health_score: "Global health",
  ledger_integrity_score: "Ledger integrity (no invariant check in the last 24h)",
  reconciliation_score: "Reconciliation (no recent run)",
  infrastructure_health_score: "Infrastructure (no recent scheduler runs)",
  transaction_success_rate: "Transaction success (no transactions in the last 24h)",
  fraud_risk_score: "Fraud risk (could not be read)",
};

export function describeUnknown(keys: string[]): string[] {
  return keys.filter((k) => k !== "global_health_score").map((k) => LABELS[k] ?? k);
}

export function describeAge(seconds: number | null): string {
  if (seconds === null) return "never computed";
  if (seconds < 90) return "just now";
  if (seconds < 5400) return `${Math.round(seconds / 60)} min ago`;
  if (seconds < 172800) return `${Math.round(seconds / 3600)} h ago`;
  return `${Math.round(seconds / 86400)} days ago`;
}

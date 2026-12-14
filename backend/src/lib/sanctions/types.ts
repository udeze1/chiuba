// Generic sanctions/watchlist screening provider contract — any provider
// (a banking-partner-provided screening service, a dedicated vendor like
// ComplyAdvantage/Dow Jones, or VFD if they expose one) plugs in here.
// Business logic (sanctionsScreening.ts) depends only on this shape, never
// on a specific provider's API — same discipline as backend/src/lib/kyc/.

export type SanctionsMatch = {
  listName:    string;  // e.g. "OFAC SDN", "UN Consolidated", "EU Sanctions"
  matchedName: string;
  matchScore:  number;  // 0–100
};

export type SanctionsScreeningResult = {
  success:           boolean;
  result:            "match" | "no_match" | "error";
  riskLevel:         "low" | "medium" | "high" | "critical";
  matches:           SanctionsMatch[];
  providerReference: string | null;
  mode?:             "mock" | "live"; // set by the provider. In production a result clears a customer ONLY when mode is "live" AND providerId is a registered live provider (see index.ts); anything else is unavailable
  providerId?:       string;           // the registered id of the live provider that produced the result; recorded as sanctions_checks.provider
  message?:          string; // present on failure — safe to surface to admins, never to the screened user
};

export interface SanctionsProvider {
  screenIndividual(input: {
    fullName:    string;
    dateOfBirth?: string;
    nationality?: string;
  }): Promise<SanctionsScreeningResult>;
}

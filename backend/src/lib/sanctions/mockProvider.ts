// Mock sanctions provider — development and test ONLY. It is never selected in production (index.ts decides by environment, and SANCTIONS_MOCK_MODE is ignored there), its results are
// marked mode "mock", and the orchestrator refuses any non-live result in production. A real provider is added to LIVE_SANCTIONS_PROVIDERS in index.ts when one is chosen (S56-07).
import type { SanctionsProvider, SanctionsScreeningResult } from "./types";

const MOCK_MODE = process.env.SANCTIONS_MOCK_MODE !== "false";

// A small, deliberately-obvious fixture list so the mock path is testable
// without needing a real screening API — never used for a real decision.
const MOCK_WATCHLIST = ["MOCK SANCTIONED PERSON", "MOCK TEST WATCHLIST ENTRY"];

export const mockSanctionsProvider: SanctionsProvider = {
  async screenIndividual(input): Promise<SanctionsScreeningResult> {
    if (MOCK_MODE) {
      await delay(500);
      const normalized = input.fullName.trim().toUpperCase();
      const hit = MOCK_WATCHLIST.find(entry => normalized.includes(entry));

      if (hit) {
        return {
          success: true,
          mode: "mock",
          result: "match",
          riskLevel: "critical",
          matches: [{ listName: "MOCK-WATCHLIST", matchedName: hit, matchScore: 100 }],
          providerReference: `SANCTIONS-MOCK-${Date.now()}`,
        };
      }

      return {
        success: true,
        mode: "mock",
        result: "no_match",
        riskLevel: "low",
        matches: [],
        providerReference: `SANCTIONS-MOCK-${Date.now()}`,
      };
    }

    // TODO: Replace with real sanctions screening call (banking partner or
    // dedicated provider — ComplyAdvantage, Dow Jones Risk & Compliance, etc.)
    // when credentials are chosen and available.
    throw new Error("Sanctions screening live mode not yet configured");
  },
};

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

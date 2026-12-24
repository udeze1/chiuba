import type { SanctionsProvider, SanctionsScreeningResult } from "./types";
import { mockSanctionsProvider } from "./mockProvider";
import { isProductionEnvironment } from "../productionEnvironment";

// Sanctions provider selection (Stage 5, F5-7).
//
// INVARIANT: in production a mock sanctions result can never clear a customer. Selection is decided by the ENVIRONMENT, not by SANCTIONS_MOCK_MODE: that flag is ignored in production.
// In production the only provider ever returned is one explicitly REGISTERED below and named by SANCTIONS_PROVIDER. Nothing is registered today (no real sanctions provider has been chosen or
// contracted: decision S56-07), so production sanctions screening is UNAVAILABLE and every sanctions-dependent clearance is held. Development and test keep the mock.
export const LIVE_SANCTIONS_PROVIDERS: Record<string, SanctionsProvider> = {};

/** Labels that can never identify a live provider: the mock fixture, and the label the pre-Stage-5 code stamped on mock-generated rows (historical rows are untrustworthy and are never rewritten). */
const RESERVED_PROVIDER_IDS = new Set(["mock", "mock_sanctions_fixture", "chiuba_sanctions_gateway", "unverified_provider", "unregistered_provider"]);

export function isRegisteredLiveSanctionsProvider(id: unknown, registry: Record<string, SanctionsProvider> = LIVE_SANCTIONS_PROVIDERS): boolean {
  return typeof id === "string" && id.length > 0 && !RESERVED_PROVIDER_IDS.has(id) && Object.prototype.hasOwnProperty.call(registry, id);
}

/** What production uses when no live provider is registered or configured: it always fails, so screening reports "unavailable" and nothing is cleared. */
export const unavailableSanctionsProvider: SanctionsProvider = {
  async screenIndividual(): Promise<SanctionsScreeningResult> { throw new Error("sanctions screening is unavailable: no registered live provider is configured"); },
};

export function getSanctionsProvider(env: Record<string, string | undefined> = process.env, registry: Record<string, SanctionsProvider> = LIVE_SANCTIONS_PROVIDERS): SanctionsProvider {
  if (isProductionEnvironment(env)) {
    const id = (env.SANCTIONS_PROVIDER ?? "").trim();
    return isRegisteredLiveSanctionsProvider(id, registry) ? registry[id] : unavailableSanctionsProvider;
  }
  return mockSanctionsProvider;
}

export type SanctionsReadiness = { production: boolean; ready: boolean; problems: string[] };
/** Pure, testable readiness report. Production is READY only when SANCTIONS_PROVIDER names a registered live provider. Not ready is NOT a boot failure: the application runs in restricted mode and sanctions-dependent clearance stays blocked. */
export function sanctionsReadiness(env: Record<string, string | undefined> = process.env, registry: Record<string, SanctionsProvider> = LIVE_SANCTIONS_PROVIDERS): SanctionsReadiness {
  const production = isProductionEnvironment(env);
  if (!production) return { production, ready: true, problems: [] };
  const problems: string[] = [];
  const id = (env.SANCTIONS_PROVIDER ?? "").trim();
  if (!id) problems.push("SANCTIONS_PROVIDER is not set: no live sanctions provider is configured");
  else if (!isRegisteredLiveSanctionsProvider(id, registry)) problems.push("SANCTIONS_PROVIDER does not name a registered live provider (" + (Object.keys(registry).length === 0 ? "none is registered" : "unknown name") + ")");
  if ((env.SANCTIONS_MOCK_MODE ?? "").trim().toLowerCase() === "true") problems.push("SANCTIONS_MOCK_MODE=true is ignored in production: the mock provider is never used there");
  return { production, ready: problems.length === 0 || problems.every(p => p.startsWith("SANCTIONS_MOCK_MODE")), problems };
}

export type TrustedClearanceRow = { result?: string | null; provider?: string | null } | null | undefined;
/**
 * May this stored screening row support a customer clearance (the Tier 1 grant at the liveness step)? Pure.
 * Outside production: any row that is not a match (development workflows keep working). In PRODUCTION: only a "no_match"/clear row whose provider label is a REGISTERED live provider id.
 * Null, mock, unknown and legacy labels are rejected: historical provider labels are not proof of live screening and are never rewritten.
 */
export function sanctionsRowTrustedForClearance(row: TrustedClearanceRow, env: Record<string, string | undefined> = process.env, registry: Record<string, SanctionsProvider> = LIVE_SANCTIONS_PROVIDERS): boolean {
  if (!row || !row.result || row.result === "match") return false;
  if (!isProductionEnvironment(env)) return true;
  return (row.result === "no_match" || row.result === "clear") && isRegisteredLiveSanctionsProvider(row.provider, registry);
}

export type { SanctionsProvider, SanctionsScreeningResult, SanctionsMatch } from "./types";

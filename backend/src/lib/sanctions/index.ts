import type { SanctionsProvider } from "./types";
import { mockSanctionsProvider } from "./mockProvider";

// Swap point for future providers — add a branch (or an env-driven selector)
// here; the screening orchestration and its callers never change.
export function getSanctionsProvider(): SanctionsProvider {
  return mockSanctionsProvider;
}

export type { SanctionsProvider, SanctionsScreeningResult, SanctionsMatch } from "./types";

// KYC adapter (Stage 5, A2): the one place routes call a KYC provider through. It validates the INPUT (Chiuba-side), makes ONE provider call per ATTEMPT, and turns whatever comes back, or is thrown, into kyc.v1 results.
// Without a reliability context it makes a single attempt. With one, callProvider (providerCall.ts) owns the LOGICAL SUBMISSION: its attempts, the timeout, the bounded retry for safe failure classes only, single flight and the call history.
// The adapter itself knows nothing about any specific provider's fields. A live provider is wired behind the same
// KYCProvider interface when VFD specifications exist; until then live mode throws "not configured", which this adapter reports as unavailable.
import type { KYCProvider } from "./types";
import { createHash } from "node:crypto";
import { fromIdentityLookup, fromLivenessAndMatch, fromThrown, validateIdentityInput, validateImageInput, makeResult, type KycMode, type KycOperationResult } from "./contract";
import { callProvider, type CallArgs } from "./providerCall";

/** Optional reliability context. When given, the single provider call goes through callProvider (timeout, bounded retry per policy, single flight, call history, late-answer handling). Without it the adapter calls once, directly. */
export type ReliabilityContext = { subjectUserId: string; provider: string; overrides?: Partial<Pick<CallArgs<unknown>, "config" | "store" | "audit" | "sleep" | "random" | "now" | "idempotencyKey" | "correlationId">> };
// The input fingerprint is an IN-MEMORY single-flight key only (never stored, logged or sent); it keeps two different inputs from sharing one call.
const fingerprint = (...parts: string[]) => createHash("sha256").update(parts.join("\u0000")).digest("hex");

/** mock unless VFD_MOCK_MODE is explicitly "false" (the same rule the liveness policy already uses). */
export function kycProviderMode(env: Record<string, string | undefined> = process.env): KycMode { return env.VFD_MOCK_MODE === "false" ? "live" : "mock"; }

export type IdentityLookupOutcome = KycOperationResult & { verifiedFullName: string | null; matchScore: number | null };

export async function runIdentityLookup(provider: KYCProvider, idType: unknown, value: unknown, mode: KycMode = kycProviderMode(), rel?: ReliabilityContext): Promise<IdentityLookupOutcome> {
  const rejected = validateIdentityInput(idType, value, mode);
  if (rejected) return { ...rejected, verifiedFullName: null, matchScore: null };            // Chiuba-side: no provider call, no cost
  if (rel) {
    const out = await callProvider<unknown>({ operation: "identity_lookup", subjectUserId: rel.subjectUserId, provider: rel.provider, mode, dedupeKey: fingerprint(String(idType), String(value)), idType: idType === "BVN" ? "bvn" : "nin",
      call: () => (idType === "BVN" ? provider.verifyBVN(value as string) : provider.verifyNIN(value as string)), classify: r => fromIdentityLookup(r, mode), ...(rel.overrides ?? {}) });
    const mapped = out.raw !== undefined ? fromIdentityLookup(out.raw, mode) : null;
    return mapped && mapped.outcome === out.result.outcome ? mapped : { ...out.result, verifiedFullName: null, matchScore: null };
  }
  let raw: unknown;
  try { raw = idType === "BVN" ? await provider.verifyBVN(value as string) : await provider.verifyNIN(value as string); }
  catch (err) { return { ...fromThrown("identity_lookup", mode, err), verifiedFullName: null, matchScore: null }; }
  return fromIdentityLookup(raw, mode);
}

export type LivenessAndMatchOutcome = { liveness: KycOperationResult; imageMatch: KycOperationResult; validated: { success: boolean; livenessScore: number | null; matchScore: number | null; providerReference: string | null } | null };

/** One provider call that genuinely returns both signals (today's mock) is split into TWO separately recorded operation results. No extra paid call is ever made to supply a missing half. */
export async function runLivenessAndMatch(provider: KYCProvider, image: unknown, mode: KycMode = kycProviderMode(), rel?: ReliabilityContext): Promise<LivenessAndMatchOutcome> {
  const rejected = validateImageInput(image, "liveness", mode);
  if (rejected) return { liveness: rejected, imageMatch: makeResult({ operation: "image_match", mode, outcome: "rejected_input", failureClass: "invalid_input" }), validated: null };
  if (rel) {
    const out = await callProvider<unknown>({ operation: "liveness", subjectUserId: rel.subjectUserId, provider: rel.provider, mode, dedupeKey: fingerprint(String(image)),
      call: () => provider.verifyLiveness(image as string), classify: r => fromLivenessAndMatch(r, mode).liveness, ...(rel.overrides ?? {}) });
    if (out.raw !== undefined) { const split = fromLivenessAndMatch(out.raw, mode); if (split.liveness.outcome === out.result.outcome) return split; }
    // no usable raw answer (timeout, thrown, duplicate suppressed, pending): both operations share the one non-completed outcome; no decision, no extra call
    return { liveness: out.result, imageMatch: makeResult({ operation: "image_match", mode, outcome: out.result.outcome === "completed" ? "ambiguous" : out.result.outcome, failureClass: out.result.outcome === "completed" ? "invalid_response" : out.result.failureClass }), validated: null };
  }
  let raw: unknown;
  try { raw = await provider.verifyLiveness(image as string); }
  catch (err) { return { liveness: fromThrown("liveness", mode, err), imageMatch: fromThrown("image_match", mode, err), validated: null }; }
  return fromLivenessAndMatch(raw, mode);
}

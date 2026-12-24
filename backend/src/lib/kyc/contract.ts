// KYC provider contract, version kyc.v1 (Stage 5, A2). INTERNAL contract: it is Chiuba's own, NOT a VFD specification. Nothing here names a VFD field, status, error code or endpoint, and nothing may be read as
// a confirmed provider contract. Provider-specific mapping lives behind the KYCProvider / SanctionsProvider interfaces (and later in the live adapters); this module only validates what comes back.
//
// Five outcomes (founder decision, A2):
//   completed       the provider answered and the answer is structurally valid for THIS operation (the decision may still be negative)
//   pending         accepted, no final answer yet                                     -> never clears
//   unavailable     timeout / network / provider error / no answer                    -> never clears
//   rejected_input  Chiuba-side input validation failed BEFORE any provider call      -> never clears; NOT a provider result
//   ambiguous       an answer arrived but cannot be classified safely                  -> never clears
// Only a `completed` result with an affirmative decision may satisfy a verification operation. success:true alone never does.

export const KYC_CONTRACT_VERSION = "kyc.v1" as const;
export const KYC_OPERATIONS = ["identity_lookup", "liveness", "image_match", "sanctions_screen"] as const;
export type KycOperation = (typeof KYC_OPERATIONS)[number];
export const KYC_OUTCOMES = ["completed", "pending", "unavailable", "rejected_input", "ambiguous"] as const;
export type KycOutcome = (typeof KYC_OUTCOMES)[number];
/** "invalid_input" is Chiuba-side validation (rejected_input only). The rest classify a provider-side or transport failure. */
export const KYC_FAILURE_CLASSES = ["timeout", "network", "provider_error", "provider_refused", "invalid_response", "auth_or_config", "rate_limited", "duplicate_request", "invalid_input", "internal"] as const;
export type KycFailureClass = (typeof KYC_FAILURE_CLASSES)[number];
/** Chiuba-derived decision, never provider text: positive = verified / passed / cleared; negative = definitively not; review = a person must look (sanctions match); none = no decision (any non-completed outcome). */
export type KycDecision = "positive" | "negative" | "review" | "none";
export type KycMode = "mock" | "live";

export interface KycOperationResult {
  contractVersion: typeof KYC_CONTRACT_VERSION;
  operation: KycOperation;
  mode: KycMode;
  outcome: KycOutcome;
  failureClass: KycFailureClass | null;
  decision: KycDecision;
  providerReference: string | null;
  score: number | null;      // the necessary score only; its scale is provider-defined and unknown (D-K8): never interpreted here
  message: string | null;    // customer-safe provider message for a definitive negative, else null; never raw provider text otherwise
}

/** Builds a result and enforces the contract invariants (a violation is a Chiuba bug, so it throws). */
export function makeResult(r: { operation: KycOperation; mode: KycMode; outcome: KycOutcome; failureClass?: KycFailureClass | null; decision?: KycDecision; providerReference?: string | null; score?: number | null; message?: string | null }): KycOperationResult {
  const out: KycOperationResult = {
    contractVersion: KYC_CONTRACT_VERSION, operation: r.operation, mode: r.mode, outcome: r.outcome, failureClass: r.failureClass ?? null,
    decision: r.decision ?? "none", providerReference: r.providerReference ?? null, score: r.score ?? null, message: r.message ?? null,
  };
  const bad = (why: string): never => { throw new Error("kyc.v1 invariant violated: " + why); };
  if (out.outcome === "completed") { if (out.decision === "none") bad("completed needs a decision"); if (out.failureClass !== null) bad("completed has no failure class"); }
  else { if (out.decision !== "none") bad("only a completed result carries a decision"); if (out.failureClass === null && out.outcome !== "pending") bad(out.outcome + " needs a failure class"); }
  if (out.outcome === "rejected_input" && out.failureClass !== "invalid_input") bad("rejected_input is Chiuba-side validation (invalid_input)");
  if (out.failureClass === "invalid_input" && out.outcome !== "rejected_input") bad("invalid_input belongs to rejected_input only");
  return out;
}

/** Only a completed result with an affirmative decision may satisfy a verification operation. */
export function satisfiesOperation(r: KycOperationResult, operation: KycOperation): boolean {
  return r.contractVersion === KYC_CONTRACT_VERSION && r.operation === operation && r.outcome === "completed" && r.decision === "positive";
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** Generic transport-level classification of a thrown error. No provider-specific error code is assumed. */
export function classifyThrown(err: unknown): KycFailureClass {
  const text = `${(err as { code?: unknown })?.code ?? ""} ${err instanceof Error ? err.name + " " + err.message : String(err)}`;
  if (/timed?[ -]?out|ETIMEDOUT|ESOCKETTIMEDOUT|AbortError/i.test(text)) return "timeout";
  if (/ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EPIPE|fetch failed|network/i.test(text)) return "network";
  if (/not (yet )?configured|credential|api key|unauthori[sz]ed|forbidden/i.test(text)) return "auth_or_config";
  return "provider_error";
}

/**
 * Did the call DEFINITELY fail before the provider could have processed it? Only then is "unavailable" (and a retry) justified. True for: the connection could not be established (name not found, refused) and
 * "live mode not configured" (nothing was sent). Everything else (a timeout, a reset or lost connection, any other thrown error) is UNCERTAIN: the provider may have completed and billed the request even though no answer reached Chiuba.
 */
export function isDefiniteFailureBeforeCompletion(err: unknown): boolean {
  const text = `${(err as { code?: unknown })?.code ?? ""} ${err instanceof Error ? err.name + " " + err.message : String(err)}`;
  return /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|not (yet )?configured/i.test(text);
}

/** A thrown error is UNAVAILABLE only when the failure was definitely before provider completion; otherwise it is AMBIGUOUS (uncertain completion). Never a clearance either way; only the first may be retried. */
export function fromThrown(operation: KycOperation, mode: KycMode, err: unknown): KycOperationResult {
  return makeResult({ operation, mode, outcome: isDefiniteFailureBeforeCompletion(err) ? "unavailable" : "ambiguous", failureClass: classifyThrown(err) });
}

// ── Chiuba-side input validation (BEFORE any provider call; never a provider result) ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
export function validateIdentityInput(idType: unknown, value: unknown, mode: KycMode): KycOperationResult | null {
  const bad = () => makeResult({ operation: "identity_lookup", mode, outcome: "rejected_input", failureClass: "invalid_input" });
  if (idType !== "BVN" && idType !== "NIN") return bad();
  if (typeof value !== "string" || !/^\d{11}$/.test(value)) return bad();
  return null;
}
export function validateImageInput(image: unknown, operation: "liveness" | "image_match", mode: KycMode): KycOperationResult | null {
  return typeof image === "string" && image.length > 0 ? null : makeResult({ operation, mode, outcome: "rejected_input", failureClass: "invalid_input" });
}

// ── Mapping what the existing provider interfaces return into kyc.v1 results ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** Identity lookup (BVN / NIN). success:true with a missing name or reference is NOT a verification: it is ambiguous. success:false is the provider's definitive negative. */
export function fromIdentityLookup(raw: unknown, mode: KycMode): KycOperationResult & { verifiedFullName: string | null; matchScore: number | null } {
  const ambiguous = () => ({ ...makeResult({ operation: "identity_lookup", mode, outcome: "ambiguous", failureClass: "invalid_response" }), verifiedFullName: null, matchScore: null });
  if (!isObj(raw) || typeof raw.success !== "boolean") return ambiguous();
  if (raw.matchScore !== undefined && raw.matchScore !== null && !finite(raw.matchScore)) return ambiguous();
  const matchScore = finite(raw.matchScore) ? raw.matchScore : null;
  if (raw.success === false) {
    if (raw.providerReference !== undefined && raw.providerReference !== null && typeof raw.providerReference !== "string") return ambiguous();
    return { ...makeResult({ operation: "identity_lookup", mode, outcome: "completed", decision: "negative", providerReference: typeof raw.providerReference === "string" ? raw.providerReference : null, message: nonEmpty(raw.message) ? raw.message : null }), verifiedFullName: null, matchScore };
  }
  if (!nonEmpty(raw.verifiedFullName) || !nonEmpty(raw.providerReference)) return ambiguous();   // no implicit clearance from success:true
  return { ...makeResult({ operation: "identity_lookup", mode, outcome: "completed", decision: "positive", providerReference: raw.providerReference, score: matchScore }), verifiedFullName: raw.verifiedFullName.trim(), matchScore };
}

/** Liveness and image match are SEPARATE operations with separately recorded outcomes. A combined provider call is accepted only because it can be split into two results; a missing or invalid half makes THAT operation ambiguous and never clears it. */
export function fromLivenessAndMatch(raw: unknown, mode: KycMode): { liveness: KycOperationResult; imageMatch: KycOperationResult; validated: { success: boolean; livenessScore: number | null; matchScore: number | null; providerReference: string | null } | null } {
  const amb = (op: "liveness" | "image_match") => makeResult({ operation: op, mode, outcome: "ambiguous", failureClass: "invalid_response" });
  if (!isObj(raw) || typeof raw.success !== "boolean") return { liveness: amb("liveness"), imageMatch: amb("image_match"), validated: null };
  const ref = typeof raw.providerReference === "string" && raw.providerReference.length > 0 ? raw.providerReference : null;
  const l = raw.livenessScore, m = raw.matchScore;
  const livenessValid = l === null || l === undefined || finite(l); const matchValid = m === null || m === undefined || finite(m);
  const half = (op: "liveness" | "image_match", valid: boolean, score: unknown) => {
    if (!valid) return amb(op);
    if (op === "image_match" && raw.success === true && !finite(score)) return amb(op);                        // a pass with no match score is not an image-match result
    return makeResult({ operation: op, mode, outcome: "completed", decision: raw.success === true ? "positive" : "negative", providerReference: ref, score: finite(score) ? score : null });
  };
  const liveness = half("liveness", livenessValid, l), imageMatch = half("image_match", matchValid, m);
  // The liveness half is the decisive one: if it is not a valid completed result the whole answer is unusable (a pass with an invalid liveness score is never a pass). A bad image-match half alone stays usable; the policy then refuses it in live mode.
  return { liveness, imageMatch, validated: liveness.outcome !== "completed" ? null : { success: raw.success === true, livenessScore: livenessValid && finite(l) ? l : null, matchScore: matchValid && finite(m) ? m : null, providerReference: ref } };
}

const RISK = new Set(["low", "medium", "high", "critical"]);
/** Sanctions screening. A result clears only as completed/positive (no_match). success:false, error, pending, unknown or malformed answers are never a clearance. */
export function fromSanctionsResult(raw: unknown, mode: KycMode): KycOperationResult {
  const op = "sanctions_screen" as const;
  // Any sign of a match is NEVER dropped, whatever else is malformed or contradictory: it goes to the AML-case and STR path as a match needing review.
  if (isObj(raw) && raw.result === "match") return makeResult({ operation: op, mode, outcome: "completed", decision: "review", providerReference: typeof raw.providerReference === "string" ? raw.providerReference : null });
  if (!isObj(raw) || typeof raw.success !== "boolean") return makeResult({ operation: op, mode, outcome: "ambiguous", failureClass: "invalid_response" });
  if (raw.success === false || raw.result === "error") return makeResult({ operation: op, mode, outcome: "unavailable", failureClass: "provider_error" });
  if (raw.result === "pending") return makeResult({ operation: op, mode, outcome: "pending" });
  if (raw.result !== "match" && raw.result !== "no_match") return makeResult({ operation: op, mode, outcome: "ambiguous", failureClass: "invalid_response" });
  // Only a clean "no_match" needs full validity to clear.
  const matches = raw.matches;
  const matchesOk = Array.isArray(matches) && matches.every(x => isObj(x) && nonEmpty(x.listName) && nonEmpty(x.matchedName) && finite(x.matchScore));
  const refOk = raw.providerReference === null || raw.providerReference === undefined || typeof raw.providerReference === "string";
  if (!matchesOk || !RISK.has(String(raw.riskLevel)) || !refOk) return makeResult({ operation: op, mode, outcome: "ambiguous", failureClass: "invalid_response" });
  if ((matches as unknown[]).length > 0) return makeResult({ operation: op, mode, outcome: "ambiguous", failureClass: "invalid_response" });   // contradictory: no_match with matches
  return makeResult({ operation: op, mode, outcome: "completed", decision: "positive", providerReference: typeof raw.providerReference === "string" ? raw.providerReference : null });
}

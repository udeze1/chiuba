// ── Liveness / image-match attempt: the contract a result must satisfy before it counts as a security check ──────────────────────────────────────────────────
// STATUS: PREPARED, NOT WIRED. No route, table or screen uses this yet, and no real VFD call exists: VFD's liveness / image-match request and response formats are NOT confirmed
// (see docs/launch/AUTH_RECOVERY_AND_LIVENESS_DESIGN.md section 1). This file fixes, ahead of that integration, what a result has to PROVE before anything may rely on it, so that the
// provider code cannot quietly weaken it later. Pure functions: nothing here calls a provider, a database or the network.
//
// A liveness result is evidence that a live person is present and (if image match is available) resembles the BVN/NIN photo already verified for THIS account. It is never an
// identity by itself and never replaces the phone code or the account PIN; it is one more check in front of sensitive steps (replacement-device binding, PIN recovery).
export type LivenessPurpose = "new_device" | "pin_recovery";
export type LivenessAttempt = {
  id: string;
  userId: string;
  sessionId: string;                 // the Supabase session the attempt was started in
  deviceId: string | null;           // the device the attempt was started from (null only before any device exists)
  purpose: LivenessPurpose;
  createdAt: number;                 // ms since epoch, set by the SERVER when the attempt is created
  expiresAt: number;
  consumedAt: number | null;         // set once, when a sensitive step uses the result: a result can be used exactly once
  providerMode: "mock" | "live";     // taken from the server's own configuration at creation, never from the client
  providerReference: string | null;  // the provider's id for the check (kept for audit); the selfie image itself is NOT stored
  livenessScore: number | null;      // provider-defined scale; compared only against an operator-supplied threshold
  matchScore: number | null;         // selfie vs the account's verified BVN/NIN photo; null when the provider did not do an image match
  providerPassed: boolean;           // the provider's own verdict, verified server-side from the provider response (never accepted from the client)
};

export const LIVENESS_ATTEMPT_TTL_MS = 10 * 60_000;       // an unused result stops counting after 10 minutes

export type LivenessThresholds = { minLiveness: number; minMatch: number | null };

/** Thresholds come from operator configuration, never from code: the provider's scale is unknown. Missing or invalid -> null -> nothing can pass (fail closed). */
export function thresholdsFromEnv(env: Record<string, string | undefined> = process.env): LivenessThresholds | null {
  const live = Number(env.LIVENESS_MIN_SCORE);
  if (env.LIVENESS_MIN_SCORE === undefined || env.LIVENESS_MIN_SCORE === "" || !Number.isFinite(live)) return null;
  const rawMatch = env.IMAGE_MATCH_MIN_SCORE;
  const match = rawMatch === undefined || rawMatch === "" ? null : Number(rawMatch);
  if (match !== null && !Number.isFinite(match)) return null;
  return { minLiveness: live, minMatch: match };
}

export type LivenessVerdict = { satisfied: true } | { satisfied: false; reason: string };

/**
 * Does this stored attempt satisfy a security requirement RIGHT NOW, for exactly this account, session, device and purpose?
 * `requireImageMatch`: the requirement needs the person to match the verified identity photo (PIN recovery does; a bare presence check does not).
 * `production`: a MOCK result never satisfies a requirement in production (a mock only proves that a photo-shaped payload arrived).
 */
export function evaluateLivenessAttempt(
  attempt: LivenessAttempt | null,
  ctx: { userId: string; sessionId: string; deviceId: string | null; purpose: LivenessPurpose; now: number; production: boolean; requireImageMatch: boolean; thresholds: LivenessThresholds | null },
): LivenessVerdict {
  const no = (reason: string): LivenessVerdict => ({ satisfied: false, reason });
  if (!attempt) return no("no_attempt");
  if (attempt.userId !== ctx.userId) return no("wrong_account");
  if (attempt.sessionId !== ctx.sessionId) return no("wrong_session");
  if ((attempt.deviceId ?? null) !== (ctx.deviceId ?? null)) return no("wrong_device");
  if (attempt.purpose !== ctx.purpose) return no("wrong_purpose");
  if (attempt.consumedAt !== null) return no("already_used");
  if (ctx.now >= attempt.expiresAt || ctx.now < attempt.createdAt) return no("expired");
  if (attempt.providerMode === "mock" && ctx.production) return no("mock_not_accepted_in_production");
  if (!attempt.providerPassed) return no("provider_did_not_pass");
  if (!ctx.thresholds) return no("thresholds_not_configured");
  if (attempt.livenessScore === null || attempt.livenessScore < ctx.thresholds.minLiveness) return no("liveness_below_threshold");
  if (ctx.requireImageMatch) {
    if (ctx.thresholds.minMatch === null) return no("match_threshold_not_configured");
    if (attempt.matchScore === null) return no("image_match_unavailable");
    if (attempt.matchScore < ctx.thresholds.minMatch) return no("image_match_below_threshold");
  }
  return { satisfied: true };
}

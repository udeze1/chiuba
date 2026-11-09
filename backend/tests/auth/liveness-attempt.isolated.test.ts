import { describe, it, expect } from "vitest";
import { evaluateLivenessAttempt, thresholdsFromEnv, LIVENESS_ATTEMPT_TTL_MS, type LivenessAttempt } from "../../src/lib/kyc/livenessAttempt";

// The contract a liveness / image-match result must meet before anything may rely on it. PREPARED, not wired, and no provider is called: VFD's real API is unconfirmed.
const NOW = 1_800_000_000_000;
const attempt = (o: Partial<LivenessAttempt> = {}): LivenessAttempt => ({
  id: "a1", userId: "u1", sessionId: "s1", deviceId: "d1", purpose: "pin_recovery", createdAt: NOW - 60_000, expiresAt: NOW - 60_000 + LIVENESS_ATTEMPT_TTL_MS, consumedAt: null,
  providerMode: "live", providerReference: "ref", livenessScore: 0.9, matchScore: 0.9, providerPassed: true, ...o,
});
const ctx = (o: Record<string, unknown> = {}) => ({ userId: "u1", sessionId: "s1", deviceId: "d1", purpose: "pin_recovery" as const, now: NOW, production: true, requireImageMatch: true, thresholds: { minLiveness: 0.8, minMatch: 0.8 }, ...o });
const why = (a: LivenessAttempt | null, c = ctx()) => { const v = evaluateLivenessAttempt(a, c); return v.satisfied ? "OK" : v.reason; };

describe("a result counts only for the exact account, session, device and purpose it was made for", () => {
  it("a good live result for the right context is accepted", () => { expect(why(attempt())).toBe("OK"); });
  it.each([
    ["another account's result", { userId: "u2" }, "wrong_account"],
    ["a result from another sign-in session", { sessionId: "s2" }, "wrong_session"],
    ["a result from another device", { deviceId: "d2" }, "wrong_device"],
    ["a result made for a different purpose", { purpose: "new_device" }, "wrong_purpose"],
  ])("%s is refused", (_n, over, reason) => { expect(why(attempt(), ctx(over))).toBe(reason); });
  it("no attempt at all is refused", () => { expect(why(null)).toBe("no_attempt"); });
});

describe("expiry and replay", () => {
  it("expires after its window and is not valid before it started", () => {
    expect(why(attempt(), ctx({ now: NOW + LIVENESS_ATTEMPT_TTL_MS }))).toBe("expired");
    expect(why(attempt({ createdAt: NOW + 1000, expiresAt: NOW + 1000 + LIVENESS_ATTEMPT_TTL_MS }))).toBe("expired");
  });
  it("can be used once: a consumed result is refused (replay protection)", () => { expect(why(attempt({ consumedAt: NOW - 1 }))).toBe("already_used"); });
});

describe("fail closed", () => {
  it("a MOCK result never satisfies a production requirement, but may in development", () => {
    expect(why(attempt({ providerMode: "mock" }))).toBe("mock_not_accepted_in_production");
    expect(why(attempt({ providerMode: "mock" }), ctx({ production: false }))).toBe("OK");
  });
  it("the provider's own verdict must be a pass, verified on the server", () => { expect(why(attempt({ providerPassed: false }))).toBe("provider_did_not_pass"); });
  it("thresholds must be configured by an operator; without them nothing passes", () => {
    expect(why(attempt(), ctx({ thresholds: null }))).toBe("thresholds_not_configured");
    expect(thresholdsFromEnv({})).toBeNull(); expect(thresholdsFromEnv({ LIVENESS_MIN_SCORE: "abc" })).toBeNull(); expect(thresholdsFromEnv({ LIVENESS_MIN_SCORE: "0.8", IMAGE_MATCH_MIN_SCORE: "x" })).toBeNull();
    expect(thresholdsFromEnv({ LIVENESS_MIN_SCORE: "0.8", IMAGE_MATCH_MIN_SCORE: "0.7" })).toEqual({ minLiveness: 0.8, minMatch: 0.7 });
    expect(thresholdsFromEnv({ LIVENESS_MIN_SCORE: "0.8" })).toEqual({ minLiveness: 0.8, minMatch: null });
  });
  it("scores below the threshold, or a missing liveness score, are refused", () => {
    expect(why(attempt({ livenessScore: 0.5 }))).toBe("liveness_below_threshold"); expect(why(attempt({ livenessScore: null }))).toBe("liveness_below_threshold");
  });
  it("when an image match is required: missing, below-threshold, or unconfigured match all refuse; when it is not required a presence-only result may pass", () => {
    expect(why(attempt({ matchScore: null }))).toBe("image_match_unavailable");
    expect(why(attempt({ matchScore: 0.2 }))).toBe("image_match_below_threshold");
    expect(why(attempt(), ctx({ thresholds: { minLiveness: 0.8, minMatch: null } }))).toBe("match_threshold_not_configured");
    expect(why(attempt({ matchScore: null }), ctx({ requireImageMatch: false }))).toBe("OK");
  });
});

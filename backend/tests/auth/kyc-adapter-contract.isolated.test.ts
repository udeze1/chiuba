import { describe, it, expect } from "vitest";
import {
  KYC_OUTCOMES, KYC_FAILURE_CLASSES, makeResult, satisfiesOperation, classifyThrown, fromThrown, validateIdentityInput, validateImageInput, fromIdentityLookup, fromLivenessAndMatch, fromSanctionsResult,
} from "../../src/lib/kyc/contract";
import { runIdentityLookup, runLivenessAndMatch, kycProviderMode } from "../../src/lib/kyc/adapter";
import type { KYCProvider } from "../../src/lib/kyc/types";

// ISOLATED: Stage 5 A2. The kyc.v1 contract and adapter, driven by SIMULATED provider responses. This is Chiuba's INTERNAL contract: it proves validation and fail-closed behaviour, and says nothing about VFD's real API,
// whose specification does not exist yet. No field below is a VFD field.
const sim = (over: Partial<KYCProvider> = {}): KYCProvider => ({
  verifyBVN: async () => ({ success: true, verifiedFullName: "Ada Obi", providerReference: "ref-1" }), verifyNIN: async () => ({ success: true, verifiedFullName: "Ada Obi", providerReference: "ref-2" }),
  verifyLiveness: async () => ({ success: true, livenessScore: 0.9, matchScore: 0.8, providerReference: "lv-1" }), ...over,
});
const NUM = "12345678901";

describe("the five outcomes and the invariants", () => {
  it("exactly the five approved outcomes exist", () => { expect([...KYC_OUTCOMES]).toEqual(["completed", "pending", "unavailable", "rejected_input", "ambiguous"]); });
  it("rejected_input is Chiuba-side validation: it must carry invalid_input, and invalid_input belongs to it alone", () => {
    expect(() => makeResult({ operation: "identity_lookup", mode: "mock", outcome: "rejected_input", failureClass: "provider_error" })).toThrow(/invariant/);
    expect(() => makeResult({ operation: "identity_lookup", mode: "mock", outcome: "unavailable", failureClass: "invalid_input" })).toThrow(/invariant/);
    expect(makeResult({ operation: "identity_lookup", mode: "mock", outcome: "rejected_input", failureClass: "invalid_input" }).decision).toBe("none");
    expect(KYC_FAILURE_CLASSES).toContain("invalid_input");
  });
  it("only a completed result carries a decision; a completed result carries no failure class; failures need a class", () => {
    expect(() => makeResult({ operation: "liveness", mode: "mock", outcome: "unavailable", failureClass: "timeout", decision: "positive" })).toThrow(/invariant/);
    expect(() => makeResult({ operation: "liveness", mode: "mock", outcome: "completed" })).toThrow(/invariant/);
    expect(() => makeResult({ operation: "liveness", mode: "mock", outcome: "completed", decision: "positive", failureClass: "timeout" })).toThrow(/invariant/);
    expect(() => makeResult({ operation: "liveness", mode: "mock", outcome: "ambiguous" })).toThrow(/invariant/);
    expect(makeResult({ operation: "liveness", mode: "mock", outcome: "pending" }).decision).toBe("none");
  });
  it("satisfiesOperation: only a completed, affirmative result FOR THAT operation", () => {
    const pos = makeResult({ operation: "liveness", mode: "live", outcome: "completed", decision: "positive" });
    expect(satisfiesOperation(pos, "liveness")).toBe(true); expect(satisfiesOperation(pos, "image_match")).toBe(false); expect(satisfiesOperation(pos, "identity_lookup")).toBe(false);
    for (const outcome of ["pending", "unavailable", "ambiguous", "rejected_input"] as const) {
      const r = makeResult({ operation: "liveness", mode: "live", outcome, failureClass: outcome === "pending" ? null : outcome === "rejected_input" ? "invalid_input" : "provider_error" }); expect(satisfiesOperation(r, "liveness")).toBe(false);
    }
    expect(satisfiesOperation(makeResult({ operation: "liveness", mode: "live", outcome: "completed", decision: "negative" }), "liveness")).toBe(false);
    expect(satisfiesOperation(makeResult({ operation: "sanctions_screen", mode: "live", outcome: "completed", decision: "review" }), "sanctions_screen")).toBe(false);
  });
});

describe("Chiuba-side input validation happens before any provider call", () => {
  it("rejects a bad identifier type or a number that is not 11 digits", () => {
    for (const [t, v] of [["BVN", "123"], ["BVN", "1234567890a"], ["NIN", ""], ["PASSPORT", NUM], [undefined, NUM], ["BVN", undefined], ["BVN", 12345678901], ["NIN", "123456789012"]] as const) {
      expect(validateIdentityInput(t, v, "mock")?.outcome, `${t}/${String(v)}`).toBe("rejected_input");
    }
    expect(validateIdentityInput("BVN", NUM, "mock")).toBeNull(); expect(validateIdentityInput("NIN", NUM, "live")).toBeNull();
  });
  it("rejects a missing image", () => { for (const i of [undefined, null, "", 5]) expect(validateImageInput(i, "liveness", "mock")?.outcome).toBe("rejected_input"); expect(validateImageInput("abc", "liveness", "mock")).toBeNull(); });
  it("the adapter makes NO provider call for rejected input", async () => {
    let calls = 0; const p = sim({ verifyBVN: async () => { calls++; return { success: true, verifiedFullName: "x", providerReference: "r" }; }, verifyLiveness: async () => { calls++; return { success: true, livenessScore: 1, matchScore: 1, providerReference: "r" }; } });
    expect((await runIdentityLookup(p, "BVN", "123")).outcome).toBe("rejected_input"); const lm = await runLivenessAndMatch(p, ""); expect(lm.liveness.outcome).toBe("rejected_input"); expect(lm.imageMatch.outcome).toBe("rejected_input"); expect(calls).toBe(0);
  });
});

describe("identity lookup: success:true alone never verifies", () => {
  it("a complete affirmative answer is completed/positive", async () => {
    const r = await runIdentityLookup(sim(), "BVN", NUM, "mock"); expect(r).toMatchObject({ outcome: "completed", decision: "positive", providerReference: "ref-1", verifiedFullName: "Ada Obi", operation: "identity_lookup", contractVersion: "kyc.v1" }); expect(satisfiesOperation(r, "identity_lookup")).toBe(true);
  });
  it("the provider's definitive negative is completed/negative with its safe message (not unavailable, not positive)", async () => {
    const r = await runIdentityLookup(sim({ verifyBVN: async () => ({ success: false, verifiedFullName: null, providerReference: "r", message: "No match." }) }), "BVN", NUM, "mock");
    expect(r).toMatchObject({ outcome: "completed", decision: "negative", message: "No match." }); expect(satisfiesOperation(r, "identity_lookup")).toBe(false);
  });
  it("malformed, incomplete, contradictory or unexpected answers are ambiguous and fail closed", async () => {
    const bad: unknown[] = [null, undefined, "success", 7, [], {}, { success: "true" }, { success: true }, { success: true, verifiedFullName: "", providerReference: "r" }, { success: true, verifiedFullName: "  ", providerReference: "r" },
      { success: true, verifiedFullName: "Ada", providerReference: "" }, { success: true, verifiedFullName: "Ada", providerReference: 5 }, { success: true, verifiedFullName: "Ada", providerReference: "r", matchScore: "0.9" },
      { success: true, verifiedFullName: "Ada", providerReference: "r", matchScore: NaN }, { success: false, providerReference: 9 }];
    for (const raw of bad) { const r = fromIdentityLookup(raw, "mock"); expect(r.outcome, JSON.stringify(raw)).toBe("ambiguous"); expect(r.decision).toBe("none"); expect(satisfiesOperation(r, "identity_lookup")).toBe(false); }
  });
  it("a thrown error is classified by whether it DEFINITELY failed before provider completion: unavailable only then, else ambiguous; never a clearance; never carries the error text", async () => {
    for (const [err, cls, out] of [[new Error("connect ETIMEDOUT 1.2.3.4"), "timeout", "ambiguous"], [new Error("getaddrinfo ENOTFOUND host"), "network", "unavailable"], [new Error("VFD KYC live mode not yet configured"), "auth_or_config", "unavailable"], [new Error("boom"), "provider_error", "ambiguous"], ["weird", "provider_error", "ambiguous"], [new Error("read ECONNRESET"), "network", "ambiguous"]] as const) {
      const r = await runIdentityLookup(sim({ verifyBVN: async () => { throw err; } }), "BVN", NUM, "live"); expect(r.outcome).toBe(out); expect(r.failureClass).toBe(cls); expect(JSON.stringify(r)).not.toMatch(/ETIMEDOUT|ENOTFOUND|VFD|boom/);
    }
    expect(classifyThrown({ code: "ECONNRESET" })).toBe("network"); expect(fromThrown("liveness", "mock", new Error("x")).decision).toBe("none");
  });
  it("mode follows VFD_MOCK_MODE (live only when explicitly false); a mock result is marked mock", async () => {
    expect(kycProviderMode({})).toBe("mock"); expect(kycProviderMode({ VFD_MOCK_MODE: "true" })).toBe("mock"); expect(kycProviderMode({ VFD_MOCK_MODE: "false" })).toBe("live");
    expect((await runIdentityLookup(sim(), "NIN", NUM, "mock")).mode).toBe("mock"); expect((await runIdentityLookup(sim(), "NIN", NUM, "live")).mode).toBe("live");
  });
  it("NIN uses the NIN call and BVN the BVN call (distinct provider operations)", async () => {
    const seen: string[] = []; const p = sim({ verifyBVN: async () => { seen.push("bvn"); return { success: true, verifiedFullName: "A", providerReference: "r" }; }, verifyNIN: async () => { seen.push("nin"); return { success: true, verifiedFullName: "A", providerReference: "r" }; } });
    await runIdentityLookup(p, "BVN", NUM, "mock"); await runIdentityLookup(p, "NIN", NUM, "mock"); expect(seen).toEqual(["bvn", "nin"]);
  });
});

describe("liveness and image match are separate operations with separately recorded outcomes", () => {
  it("one complete call yields TWO completed results, each for its own operation", async () => {
    const r = await runLivenessAndMatch(sim(), "img", "live"); expect(r.liveness).toMatchObject({ operation: "liveness", outcome: "completed", decision: "positive", score: 0.9 }); expect(r.imageMatch).toMatchObject({ operation: "image_match", outcome: "completed", decision: "positive", score: 0.8 });
    expect(satisfiesOperation(r.liveness, "liveness")).toBe(true); expect(satisfiesOperation(r.imageMatch, "image_match")).toBe(true); expect(satisfiesOperation(r.liveness, "image_match")).toBe(false);
  });
  it("a pass with no match score: liveness stands on its own, the image-match half is AMBIGUOUS and does not clear", () => {
    const r = fromLivenessAndMatch({ success: true, livenessScore: 0.9, matchScore: null, providerReference: "r" }, "live");
    expect(r.liveness.outcome).toBe("completed"); expect(r.imageMatch.outcome).toBe("ambiguous"); expect(satisfiesOperation(r.imageMatch, "image_match")).toBe(false);
  });
  it("an invalid liveness score (string, NaN, Infinity) makes liveness ambiguous; the other half keeps its own outcome", () => {
    for (const bad of ["0.9", NaN, Infinity, {}]) { const r = fromLivenessAndMatch({ success: true, livenessScore: bad, matchScore: 0.8, providerReference: "r" }, "live"); expect(r.liveness.outcome).toBe("ambiguous"); expect(r.imageMatch.outcome).toBe("completed"); }
  });
  it("a provider failure is completed/negative on both operations, never positive", () => {
    const r = fromLivenessAndMatch({ success: false, livenessScore: 0.1, matchScore: 0.1, providerReference: "r" }, "live"); expect(r.liveness.decision).toBe("negative"); expect(r.imageMatch.decision).toBe("negative");
  });
  it("malformed or missing answers make BOTH operations ambiguous and give no validated result", () => {
    for (const raw of [null, undefined, "ok", 1, {}, { success: "yes" }]) { const r = fromLivenessAndMatch(raw, "live"); expect(r.liveness.outcome).toBe("ambiguous"); expect(r.imageMatch.outcome).toBe("ambiguous"); expect(r.validated).toBeNull(); }
  });
  it("a thrown error with uncertain completion makes both operations ambiguous and exactly ONE provider call was made (no extra paid call)", async () => {
    let calls = 0; const r = await runLivenessAndMatch(sim({ verifyLiveness: async () => { calls++; throw new Error("timeout"); } }), "img", "live");
    expect(r.liveness.outcome).toBe("ambiguous"); expect(r.imageMatch.outcome).toBe("ambiguous"); expect(r.validated).toBeNull(); expect(calls).toBe(1);
  });
  it("the adapter never calls the provider more than once per submission, whatever comes back", async () => {
    for (const answer of [{ success: true, livenessScore: 0.9, matchScore: null }, null, { success: false }]) { let calls = 0; await runLivenessAndMatch(sim({ verifyLiveness: async () => { calls++; return answer as never; } }), "img", "live"); expect(calls).toBe(1); }
  });
});

describe("sanctions results through the contract", () => {
  const good = (result: string, extra: Record<string, unknown> = {}) => ({ success: true, result, riskLevel: "low", matches: [], providerReference: "r", ...extra });
  it("only a clean, valid no_match is completed/positive", () => { const r = fromSanctionsResult(good("no_match"), "live"); expect(r).toMatchObject({ outcome: "completed", decision: "positive" }); expect(satisfiesOperation(r, "sanctions_screen")).toBe(true); });
  it("a match is completed/review and does NOT satisfy the operation", () => {
    const r = fromSanctionsResult(good("match", { riskLevel: "critical", matches: [{ listName: "L", matchedName: "N", matchScore: 99 }] }), "live"); expect(r).toMatchObject({ outcome: "completed", decision: "review" }); expect(satisfiesOperation(r, "sanctions_screen")).toBe(false);
  });
  it("ANY sign of a match is never dropped, even when everything else is malformed or contradictory", () => {
    for (const raw of [{ result: "match" }, { success: false, result: "match" }, { success: "x", result: "match" }, good("match", { matches: [] }), good("match", { riskLevel: "weird", matches: "nope" })]) expect(fromSanctionsResult(raw, "live").decision, JSON.stringify(raw)).toBe("review");
  });
  it("pending, error, failed, unknown, malformed and contradictory answers never clear", () => {
    const cases: Array<[unknown, string]> = [[good("pending"), "pending"], [good("error"), "unavailable"], [{ success: false, result: "no_match" }, "unavailable"], [null, "ambiguous"], [{}, "ambiguous"], ["no_match", "ambiguous"], [good("maybe"), "ambiguous"],
      [good("no_match", { matches: [{ listName: "L", matchedName: "N", matchScore: 5 }] }), "ambiguous"], [good("no_match", { riskLevel: "weird" }), "ambiguous"], [good("no_match", { matches: "x" }), "ambiguous"], [good("no_match", { providerReference: 5 }), "ambiguous"]];
    for (const [raw, outcome] of cases) { const r = fromSanctionsResult(raw, "live"); expect(r.outcome, JSON.stringify(raw)).toBe(outcome); expect(satisfiesOperation(r, "sanctions_screen")).toBe(false); }
  });
});

describe("provider-specific detail stays out of the contract", () => {
  it("the contract module names no provider, endpoint or provider-specific field", async () => {
    const fs = await import("node:fs"); const path = await import("node:path");
    const src = fs.readFileSync(path.join(__dirname, "../../src/lib/kyc/contract.ts"), "utf8") + fs.readFileSync(path.join(__dirname, "../../src/lib/kyc/adapter.ts"), "utf8");
    const code = src.replace(/VFD_MOCK_MODE/g, "");   // the one environment variable name the existing liveness policy already uses
    expect(code).not.toMatch(/vfd_|\/api\/|https?:\/\//i);
    expect(code.replace(/\/\/.*$/gm, "")).not.toMatch(/\bVFD\b/);
  });
});

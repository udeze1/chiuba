import { describe, it, expect, beforeEach, vi } from "vitest";
// Founder decision 2026-12-01: LIVE mode needs a durable-capable store; this is the in-memory store declared durable-capable FOR TESTS ONLY (the real durable store is tested in kyc-provider-call-store and kyc-live-durable-history).
import { MemoryProviderCallStore as __M } from "../../src/lib/kyc/providerCall";
class LiveCapableStore extends __M { readonly durable = true; async checkReady() {} }
import { callProvider, MemoryProviderCallStore, reliabilityConfigFromEnv, RELIABILITY_DEFAULTS, RETRY_POLICY, resetInFlightForTests, type CallAudit, type ReliabilityConfig, type AttemptRecord } from "../../src/lib/kyc/providerCall";
import { fromIdentityLookup, fromSanctionsResult, fromLivenessAndMatch, makeResult, satisfiesOperation, type KycOperationResult } from "../../src/lib/kyc/contract";
import { runIdentityLookup, runLivenessAndMatch } from "../../src/lib/kyc/adapter";
import type { KYCProvider } from "../../src/lib/kyc/types";

// ISOLATED: Stage 5 Priority 5. Reliability controls (timeout, bounded retry, duplicates, interruption, late answers, audit) against SIMULATED providers with an injected clock, sleep and audit. The numbers used here are test
// values; the shipped defaults are recommended, configurable and NOT approved policy (D-K9 and the provider's behaviour are undecided). Nothing here touches a real provider or the database.
const GOOD_ID = { success: true, verifiedFullName: "Ada Obi", providerReference: "ref-1" };
const cfg = (over: Partial<ReliabilityConfig> = {}): ReliabilityConfig => ({ timeoutMs: 40, maxAttempts: 1, backoffBaseMs: 100, backoffMaxMs: 250, pendingWindowMs: 60_000, ...over });
let audits: Array<{ action: string; meta: Record<string, unknown> }>; let store: MemoryProviderCallStore; let sleeps: number[]; let nowMs: number;
const audit: CallAudit = (action, meta) => { audits.push({ action, meta }); };
const sleep = async (ms: number) => { sleeps.push(ms); };
const base = (over: Record<string, unknown> = {}) => ({ subjectUserId: "u1", provider: "vendorx", mode: "live" as const, store, audit, sleep, random: () => 1, now: () => nowMs, config: cfg(), ...over });
const idCall = (op: () => Promise<unknown>, over: Record<string, unknown> = {}) => callProvider<unknown>({ operation: "identity_lookup", call: op, classify: r => fromIdentityLookup(r, "live"), ...base(over) } as never);
const actions = () => audits.map(a => a.action);
beforeEach(() => { audits = []; store = new LiveCapableStore(); sleeps = []; nowMs = Date.parse("2026-12-01T12:00:00Z"); resetInFlightForTests(); });

describe("timeout", () => {
  it("a provider that never answers is cut off: AMBIGUOUS/timeout (completion uncertain), ONE call, no retry, recorded with the timeout fact", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return new Promise(() => undefined); });
    expect(r.result).toMatchObject({ outcome: "ambiguous", failureClass: "timeout", decision: "none" }); expect(calls).toBe(1); expect(r.attempts).toBe(1); expect(sleeps).toEqual([]);
    const rows = await store.attemptsFor("identity_lookup", [...(store as unknown as { byKey: Map<string, AttemptRecord[]> }).byKey.values()][0][0].idempotencyKey);
    expect(rows.map(x => x.result.outcome)).toEqual(["pending", "ambiguous"]); expect(rows[1].timedOut).toBe(true); expect(rows[1].respondedAt).toBeNull();
    expect(actions()).toContain("kyc_provider_call_unresolved");
  });
  it("a timeout is NEVER retried, even for operations whose other failures are retryable, and even when maxAttempts allows it", async () => {
    for (const operation of ["identity_lookup", "sanctions_screen"] as const) {
      let calls = 0; resetInFlightForTests();
      const r = await callProvider<unknown>({ operation, call: () => { calls++; return new Promise(() => undefined); }, classify: () => makeResult({ operation, mode: "live", outcome: "ambiguous", failureClass: "invalid_response" }), ...base({ config: cfg({ maxAttempts: 3 }), subjectUserId: "u-" + operation }) } as never);
      expect(r.result.failureClass, operation).toBe("timeout"); expect(calls, operation).toBe(1);
    }
  });
  it("a LATE answer after a timeout is audited WITH its classified outcome and IGNORED: the recorded outcome stays ambiguous and it never clears", async () => {
    let release!: (v: unknown) => void; const slow = new Promise(res => { release = res; });
    const r = await idCall(() => slow); expect(r.result.outcome).toBe("ambiguous");
    release(GOOD_ID); await new Promise(res => setTimeout(res, 5));
    expect(actions()).toContain("kyc_provider_late_response"); const lateAudit = audits.find(a => a.action === "kyc_provider_late_response")!; expect(lateAudit.meta).toMatchObject({ lateOutcome: "completed", lateDecision: "positive", conflictsWithRecorded: true }); expect(JSON.stringify(lateAudit.meta)).not.toMatch(/Ada|12345678901/); expect(r.result.decision).toBe("none"); expect(satisfiesOperation(r.result, "identity_lookup")).toBe(false);
    const keyRows = [...(store as unknown as { byKey: Map<string, AttemptRecord[]> }).byKey.values()][0]; expect(keyRows.some(x => x.result.outcome === "completed")).toBe(false);
  });
  it("a late FAILURE after a timeout is audited and cannot raise an unhandled rejection", async () => {
    let fail!: (e: unknown) => void; const slow = new Promise((_, rej) => { fail = rej; }); await idCall(() => slow); fail(new Error("socket closed")); await new Promise(res => setTimeout(res, 5));
    expect(audits.find(a => a.action === "kyc_provider_late_response")?.meta.settled).toBe("failed");
  });
});

describe("bounded retry per operation", () => {
  const net = () => Promise.reject(Object.assign(new Error("fetch failed"), { code: "ENOTFOUND" }));
  it("default is ONE attempt: a network failure is not retried unless configured", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return net(); }); expect(calls).toBe(1); expect(r.result.failureClass).toBe("network"); expect(r.attempts).toBe(1);
    expect(RELIABILITY_DEFAULTS.maxAttempts).toBe(1);
  });
  it("identity lookup: a network failure IS retried up to maxAttempts, with exponential capped backoff, then succeeds", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return calls < 3 ? net() : Promise.resolve(GOOD_ID); }, { config: cfg({ maxAttempts: 3 }) });
    expect(calls).toBe(3); expect(r.result).toMatchObject({ outcome: "completed", decision: "positive" }); expect(r.attempts).toBe(3); expect(sleeps).toEqual([100, 200]); expect(actions().filter(a => a === "kyc_provider_retry")).toHaveLength(2);
  });
  it("backoff is capped by backoffMaxMs and jittered within [50%,100%]", async () => {
    let calls = 0; await idCall(() => { calls++; return net(); }, { config: cfg({ maxAttempts: 3, backoffBaseMs: 400, backoffMaxMs: 250 }), random: () => 0 }); expect(sleeps).toEqual([125, 125]);
  });
  it("retry exhaustion ends unavailable (never completed), exactly maxAttempts calls, one unresolved escalation", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return net(); }, { config: cfg({ maxAttempts: 3 }) });
    expect(calls).toBe(3); expect(r.result.outcome).toBe("unavailable"); expect(r.unresolved).toBe(true); expect(actions().filter(a => a === "kyc_provider_call_unresolved")).toHaveLength(1);
  });
  it("an AMBIGUOUS answer is never retried (it may already have been billed)", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return Promise.resolve({ success: true }); }, { config: cfg({ maxAttempts: 3 }) }); expect(calls).toBe(1); expect(r.result.outcome).toBe("ambiguous");
  });
  it("a definitive negative is never retried", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return Promise.resolve({ success: false, providerReference: "r", message: "No match." }); }, { config: cfg({ maxAttempts: 3 }) }); expect(calls).toBe(1); expect(r.result).toMatchObject({ outcome: "completed", decision: "negative" });
  });
  it("an auth/config failure is not retried for identity lookup", async () => {
    let calls = 0; await idCall(() => { calls++; return Promise.reject(new Error("live mode not yet configured")); }, { config: cfg({ maxAttempts: 3 }) }); expect(calls).toBe(1);
  });
  it("liveness and image match are NEVER retried by the system (customer-initiated, billed), whatever maxAttempts says", async () => {
    expect(RETRY_POLICY.liveness).toEqual([]); expect(RETRY_POLICY.image_match).toEqual([]);
    let calls = 0; const r = await callProvider<unknown>({ operation: "liveness", call: () => { calls++; return net(); }, classify: x => fromLivenessAndMatch(x, "live").liveness, ...base({ config: cfg({ maxAttempts: 3 }) }) } as never); expect(calls).toBe(1); expect(r.result.outcome).toBe("unavailable");
  });
  it("sanctions screening: a thrown provider error has UNCERTAIN completion, so it is ambiguous and is NOT retried; a definite connection failure IS retried within the bound", async () => {
    let calls = 0; const r = await callProvider<unknown>({ operation: "sanctions_screen", call: () => { calls++; return Promise.reject(new Error("boom")); }, classify: x => fromSanctionsResult(x, "live"), ...base({ config: cfg({ maxAttempts: 3 }) }) } as never);
    expect(calls).toBe(1); expect(r.result).toMatchObject({ outcome: "ambiguous", failureClass: "provider_error" });
    resetInFlightForTests(); let calls2 = 0; const d = await callProvider<unknown>({ operation: "sanctions_screen", call: () => { calls2++; return Promise.reject(Object.assign(new Error("getaddrinfo ENOTFOUND host"), { code: "ENOTFOUND" })); }, classify: x => fromSanctionsResult(x, "live"), ...base({ config: cfg({ maxAttempts: 2 }), subjectUserId: "u9" }) } as never);
    expect(calls2).toBe(2); expect(d.result).toMatchObject({ outcome: "unavailable", failureClass: "network" });
  });
  it("configuration: defaults are recommendations; env values are parsed and CLAMPED; junk falls back; nothing throws", () => {
    expect(reliabilityConfigFromEnv({})).toEqual(RELIABILITY_DEFAULTS);
    expect(reliabilityConfigFromEnv({ KYC_PROVIDER_MAX_ATTEMPTS: "9" }).maxAttempts).toBe(3); expect(reliabilityConfigFromEnv({ KYC_PROVIDER_MAX_ATTEMPTS: "0" }).maxAttempts).toBe(1);
    expect(reliabilityConfigFromEnv({ KYC_PROVIDER_TIMEOUT_MS: "5" }).timeoutMs).toBe(1_000); expect(reliabilityConfigFromEnv({ KYC_PROVIDER_TIMEOUT_MS: "9999999" }).timeoutMs).toBe(60_000);
    for (const junk of ["abc", "1.5", "NaN", "", "  "]) expect(reliabilityConfigFromEnv({ KYC_PROVIDER_TIMEOUT_MS: junk, KYC_PROVIDER_MAX_ATTEMPTS: junk }).timeoutMs).toBe(RELIABILITY_DEFAULTS.timeoutMs);
  });
});

describe("duplicate requests", () => {
  it("a completed logical request is never called again: the stored result is returned, no provider call, an audit entry", async () => {
    let calls = 0; const key = "kyc1:identity_lookup:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
    const first = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }, { idempotencyKey: key }); expect(first.result.outcome).toBe("completed");
    const again = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }, { idempotencyKey: key });
    expect(calls).toBe(1); expect(again.reusedCompleted).toBe(true); expect(again.result.decision).toBe("positive"); expect(audits.some(a => a.action === "kyc_provider_duplicate_suppressed" && a.meta.reason === "already_completed")).toBe(true);
  });
  it("two CONCURRENT identical requests (a double tap) make ONE provider call and both get the same result; neither is turned into a hold", async () => {
    let calls = 0; let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const call = () => { calls++; return gate.then(() => GOOD_ID); };
    const a = idCall(call, { config: cfg({ timeoutMs: 5_000 }), dedupeKey: "same" }); const b = idCall(call, { config: cfg({ timeoutMs: 5_000 }), dedupeKey: "same" });
    release(); const [ra, rb] = await Promise.all([a, b]); expect(calls).toBe(1); expect(ra.result.decision).toBe("positive"); expect(rb.result.decision).toBe("positive"); expect([ra.suppressedDuplicate, rb.suppressedDuplicate].filter(Boolean)).toHaveLength(1);
  });
  it("concurrent requests with DIFFERENT inputs are not merged (each gets its own call and its own answer)", async () => {
    let calls = 0; const a = idCall(() => { calls++; return Promise.resolve(GOOD_ID); }, { dedupeKey: "A", config: cfg({ timeoutMs: 5_000 }) }); const b = idCall(() => { calls++; return Promise.resolve({ ...GOOD_ID, providerReference: "ref-2" }); }, { dedupeKey: "B", config: cfg({ timeoutMs: 5_000 }) });
    const [ra, rb] = await Promise.all([a, b]); expect(calls).toBe(2); expect(ra.result.providerReference).toBe("ref-1"); expect(rb.result.providerReference).toBe("ref-2");
  });
  it("after a call finishes a later request is a new call (single flight is released, also after a failure)", async () => {
    let calls = 0; await idCall(() => { calls++; return Promise.reject(new Error("x")); }); await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }); expect(calls).toBe(2);
  });
  it("duplicate provider responses: the same attempt twice is stored once; a second COMPLETED result for one logical request is refused and the FIRST stays authoritative", async () => {
    const key = "kyc1:identity_lookup:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"; const mk = (n: number, ref: string): AttemptRecord => ({ operation: "identity_lookup", idempotencyKey: key, attemptNumber: n, phase: "finished", subjectUserId: "u1", correlationId: "c", provider: "vendorx", mode: "live", requestedAt: "2026-12-01T12:00:00Z", respondedAt: "2026-12-01T12:00:01Z", latencyMs: 1000, timedOut: false, result: makeResult({ operation: "identity_lookup", mode: "live", outcome: "completed", decision: "positive", providerReference: ref }) });
    expect(await store.recordAttempt(mk(1, "first"))).toBe("recorded"); expect(await store.recordAttempt(mk(1, "again"))).toBe("duplicate"); expect(await store.recordAttempt(mk(2, "second"))).toBe("duplicate");
    expect((await store.attemptsFor("identity_lookup", key)).map(a => a.result.providerReference)).toEqual(["first"]);
  });
  it("rejected_input is Chiuba-side validation and is never recorded as a provider interaction", async () => {
    await expect(store.recordAttempt({ operation: "identity_lookup", idempotencyKey: "kyc1:identity_lookup:cccccccc-cccc-4ccc-8ccc-cccccccccccc", attemptNumber: 1, phase: "finished", subjectUserId: "u1", correlationId: "c", provider: "vendorx", mode: "live", requestedAt: "x", respondedAt: null, latencyMs: null, timedOut: false, result: makeResult({ operation: "identity_lookup", mode: "live", outcome: "rejected_input", failureClass: "invalid_input" }) })).rejects.toThrow(/Chiuba-side/);
  });
});

describe("interrupted execution and pending transitions", () => {
  const started = (ageMs: number, key = "kyc1:identity_lookup:dddddddd-dddd-4ddd-8ddd-dddddddddddd") => store.recordAttempt({ operation: "identity_lookup", idempotencyKey: key, attemptNumber: 1, phase: "started", subjectUserId: "u1", correlationId: "c0", provider: "vendorx", mode: "live", requestedAt: new Date(nowMs - ageMs).toISOString(), respondedAt: null, latencyMs: null, timedOut: false, result: makeResult({ operation: "identity_lookup", mode: "live", outcome: "pending" }) });
  it("a call started moments ago and never finished is reported PENDING: no second provider call (it could be a second paid check)", async () => {
    await started(5_000); let calls = 0; const r = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); });
    expect(calls).toBe(0); expect(r.result.outcome).toBe("pending"); expect(r.suppressedDuplicate).toBe(true); expect(audits.some(a => a.meta.reason === "attempt_in_progress")).toBe(true);
  });
  it("a call started long ago and never finished (crash/restart) is recorded AMBIGUOUS/internal, escalated, and still NOT silently repeated", async () => {
    await started(10 * 60_000); let calls = 0; const r = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); });
    expect(calls).toBe(0); expect(r.result).toMatchObject({ outcome: "ambiguous", failureClass: "internal", decision: "none" }); expect(r.unresolved).toBe(true); expect(actions()).toContain("kyc_provider_call_interrupted");
    expect((await store.latestForSubject("u1", "identity_lookup"))?.result.outcome).toBe("ambiguous");
  });
  it("the call is written AHEAD: a started call leaves a pending record before the provider answers", async () => {
    let seenDuring: string | undefined; let release!: () => void; const gate = new Promise<void>(r => { release = r; });
    const p = idCall(() => { seenDuring = [...(store as unknown as { byKey: Map<string, AttemptRecord[]> }).byKey.values()][0]?.[0]?.result.outcome; return gate.then(() => GOOD_ID); }, { config: cfg({ timeoutMs: 5_000 }) });
    await new Promise(r => setTimeout(r, 5)); release(); await p; expect(seenDuring).toBe("pending");
  });
  it("pending -> completed: a provider that answers 'pending' and later 'completed' under the same logical request ends completed, once, with continuing numbering", async () => {
    const key = "kyc1:sanctions_screen:eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"; const answers: unknown[] = [{ success: true, result: "pending" }, { success: true, result: "no_match", riskLevel: "low", matches: [], providerReference: "r9" }];
    const run = () => callProvider<unknown>({ operation: "sanctions_screen", call: () => Promise.resolve(answers.shift()), classify: x => fromSanctionsResult(x, "live"), ...base({ idempotencyKey: key }) } as never);
    const first = await run(); expect(first.result.outcome).toBe("pending");
    const second = await run(); expect(second.result).toMatchObject({ outcome: "completed", decision: "positive" });
    const rows = await store.attemptsFor("sanctions_screen", key); expect(rows.map(x => x.result.outcome)).toEqual(["pending", "pending", "pending", "completed"]); expect(rows.map(x => x.attemptNumber)).toEqual([1, 1, 2, 2]); expect(rows.map(x => x.phase)).toEqual(["started", "finished", "started", "finished"]);
    const third = await run(); expect(third.reusedCompleted).toBe(true);
  });
  it("uncertain failure -> retry (a NEW logical request by the customer) is a fresh call; the first request's history is untouched", async () => {
    let calls = 0; const a = await idCall(() => { calls++; return Promise.reject(new Error("boom")); }); const b = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); });
    expect(calls).toBe(2); expect(a.result.outcome).toBe("ambiguous"); expect(b.result.outcome).toBe("completed");
  });
});

describe("no unintended clearance, whatever the failure", () => {
  it("no combination of timeout, error, ambiguity, pending or duplicate yields a positive decision", async () => {
    const scenarios: Array<() => Promise<unknown>> = [() => new Promise(() => undefined), () => Promise.reject(new Error("x")), () => Promise.resolve(null), () => Promise.resolve({ success: true }), () => Promise.resolve("ok")];
    for (const s of scenarios) { resetInFlightForTests(); const r = await idCall(s, { config: cfg({ maxAttempts: 3 }), subjectUserId: "u-" + Math.random() }); expect(r.result.decision).toBe("none"); expect(satisfiesOperation(r.result, "identity_lookup")).toBe(false); }
  });
  it("audit consistency: a completed call writes no escalation; an unresolved call writes exactly one", async () => {
    await idCall(() => Promise.resolve(GOOD_ID)); expect(actions()).toEqual([]); audits = [];
    await idCall(() => Promise.reject(new Error("x"))); expect(actions()).toEqual(["kyc_provider_call_unresolved"]);
  });
  it("the history holds no identity number, name, image or raw payload: only codes, scores, references and timings", async () => {
    await idCall(() => Promise.resolve({ ...GOOD_ID, extraPayload: "SECRET-RAW", verifiedFullName: "Ada Obi" }));
    const dump = JSON.stringify([...(store as unknown as { byKey: Map<string, AttemptRecord[]> }).byKey.values()]); expect(dump).not.toMatch(/SECRET-RAW|Ada Obi|12345678901/);
  });
});

describe("adapter with the reliability layer (simulated provider through the real adapter)", () => {
  const sim = (over: Partial<KYCProvider> = {}): KYCProvider => ({ verifyBVN: async () => GOOD_ID, verifyNIN: async () => GOOD_ID, verifyLiveness: async () => ({ success: true, livenessScore: 0.9, matchScore: 0.8, providerReference: "lv" }), ...over });
  const rel = (over: Record<string, unknown> = {}) => ({ subjectUserId: "u1", provider: "vendorx", overrides: { store, audit, sleep, now: () => nowMs, config: cfg({ timeoutMs: 5_000 }), ...over } });
  it("identity lookup through the layer: a valid answer completes and returns the validated name; the history holds a pending intent then the result", async () => {
    const r = await runIdentityLookup(sim(), "BVN", "12345678901", "live", rel()); expect(r).toMatchObject({ outcome: "completed", decision: "positive", verifiedFullName: "Ada Obi" });
    expect((await store.latestForSubject("u1", "identity_lookup"))?.result.outcome).toBe("completed");
  });
  it("liveness through the layer: one call yields TWO results; a timeout makes both ambiguous (uncertain) with ONE call", async () => {
    let calls = 0; const ok = await runLivenessAndMatch(sim(), "img", "live", rel()); expect(ok.liveness.outcome).toBe("completed"); expect(ok.imageMatch.outcome).toBe("completed");
    resetInFlightForTests(); const t = await runLivenessAndMatch(sim({ verifyLiveness: () => { calls++; return new Promise(() => undefined); } }), "img2", "live", rel({ config: cfg({ timeoutMs: 30 }) }));
    expect(calls).toBe(1); expect(t.liveness).toMatchObject({ outcome: "ambiguous", failureClass: "timeout" }); expect(t.imageMatch.outcome).toBe("ambiguous"); expect(t.validated).toBeNull();
  });
  it("Chiuba-side validation still happens BEFORE the layer: no provider call, nothing recorded", async () => {
    let calls = 0; const r = await runIdentityLookup(sim({ verifyBVN: async () => { calls++; return GOOD_ID; } }), "BVN", "123", "live", rel()); expect(r.outcome).toBe("rejected_input"); expect(calls).toBe(0); expect(await store.latestForSubject("u1", "identity_lookup")).toBeNull();
  });
  it("double submission of the same selfie makes one provider call", async () => {
    let calls = 0; let release!: () => void; const gate = new Promise<void>(r => { release = r; }); const p = sim({ verifyLiveness: async () => { calls++; await gate; return { success: true, livenessScore: 0.9, matchScore: 0.8, providerReference: "lv" }; } });
    const a = runLivenessAndMatch(p, "same-image", "live", rel()); const b = runLivenessAndMatch(p, "same-image", "live", rel()); release(); const [ra, rb] = await Promise.all([a, b]); expect(calls).toBe(1); expect(ra.liveness.outcome).toBe("completed"); expect(rb.liveness.outcome).toBe("completed");
  });
});

describe("source guards", () => {
  it("the reliability numbers are configurable and documented as NOT approved policy", async () => {
    const fs = await import("node:fs"); const path = await import("node:path"); const src = fs.readFileSync(path.join(__dirname, "../../src/lib/kyc/providerCall.ts"), "utf8");
    expect(src).toMatch(/NOT approved/i); expect(src).toContain("KYC_PROVIDER_TIMEOUT_MS"); expect(src).toContain("KYC_PROVIDER_MAX_ATTEMPTS");
  });
  it("routes and the sanctions orchestrator call providers only through the reliability layer", async () => {
    const fs = await import("node:fs"); const path = await import("node:path"); const rd = (p: string) => fs.readFileSync(path.join(__dirname, "../../src", p), "utf8");
    expect(rd("routes/auth.ts")).toContain("subjectUserId: userId, provider:"); expect(rd("routes/auth.ts")).toContain("subjectUserId: req.userId!, provider:"); expect(rd("lib/sanctionsScreening.ts")).toContain("callProvider<");
    expect(vi.isMockFunction(callProvider)).toBe(false);
  });
});


// ───────────── Task 2: ONE LOGICAL SUBMISSION, MANY PROVIDER ATTEMPTS (the reconciled model) ─────────────
describe("logical submission versus provider attempt", () => {
  const net = () => Promise.reject(Object.assign(new Error("fetch failed"), { code: "ENOTFOUND" }));
  const byKey = () => (store as unknown as { byKey: Map<string, AttemptRecord[]> }).byKey;
  const keyOf = () => [...byKey().keys()][0].split("|")[1];
  it("ONE logical submission, THREE attempts after definite failures: each attempt has a started and a finished record under the SAME opaque key; exactly one completed outcome; numbering 1,1,2,2,3,3", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return calls < 3 ? net() : Promise.resolve(GOOD_ID); }, { config: cfg({ maxAttempts: 3 }) });
    expect(calls).toBe(3); expect(r.result.decision).toBe("positive"); const rows = await store.attemptsFor("identity_lookup", keyOf());
    expect(rows.map(x => `${x.attemptNumber}${x.phase[0]}`)).toEqual(["1s", "1f", "2s", "2f", "3s", "3f"]); expect(rows.filter(x => x.result.outcome === "completed")).toHaveLength(1);
    expect(new Set(rows.map(x => x.idempotencyKey)).size).toBe(1); expect(keyOf()).toMatch(/^kyc1:identity_lookup:[0-9a-f-]{36}$/);
  });
  it("the logical-request key is opaque: random, different for every submission, derived from NOTHING the customer typed", async () => {
    await idCall(() => Promise.resolve(GOOD_ID)); resetInFlightForTests(); await idCall(() => Promise.resolve({ ...GOOD_ID, providerReference: "other" }), { subjectUserId: "u2" });
    const keys = [...byKey().keys()].map(k => k.split("|")[1]); expect(new Set(keys).size).toBe(2); for (const k of keys) expect(k).not.toMatch(/12345678901|Ada|ref-/);
  });
  it("a retry after a DEFINITE failure is a new attempt of the same logical submission and is never rejected", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return calls === 1 ? net() : Promise.resolve(GOOD_ID); }, { config: cfg({ maxAttempts: 2 }) }); expect([calls, r.attempts, r.result.outcome]).toEqual([2, 2, "completed"]);
  });
  it("a TIMEOUT with uncertain completion is NOT retried by the system (it may already be billed); the customer's retry is a NEW logical submission with its own key", async () => {
    let calls = 0; const a = await idCall(() => { calls++; return new Promise(() => undefined); }, { config: cfg({ maxAttempts: 3 }) }); expect(calls).toBe(1); expect(a.result.failureClass).toBe("timeout");
    resetInFlightForTests(); const b = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }); expect(calls).toBe(2); expect(b.result.outcome).toBe("completed"); expect([...byKey().keys()]).toHaveLength(2);
  });
  it("a LATE answer from the timed-out attempt arriving after a newer submission completed does not overwrite the newer valid outcome", async () => {
    let n = 0; let lateRelease!: (v: unknown) => void;
    const r1 = await idCall(() => { n++; return new Promise(res => { lateRelease = res; }); }, { config: cfg({ timeoutMs: 20 }) }); expect(r1.result.failureClass).toBe("timeout");
    resetInFlightForTests(); const r2 = await idCall(() => Promise.resolve(GOOD_ID)); expect(r2.result.outcome).toBe("completed");
    lateRelease({ success: false, providerReference: "late", message: "late negative" }); await new Promise(res => setTimeout(res, 5));
    const completedRows = [...byKey().values()].flat().filter(x => x.result.outcome === "completed"); expect(completedRows).toHaveLength(1); expect(completedRows[0].result.decision).toBe("positive");
    expect(audits.some(a => a.action === "kyc_provider_late_response")).toBe(true); expect(n).toBe(1);
  });
  it("a completed submission followed by a duplicate request (same logical key, e.g. a client resend) is NOT called again and returns the stored outcome", async () => {
    const key = "kyc1:identity_lookup:99999999-9999-4999-8999-999999999999"; let calls = 0; await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }, { idempotencyKey: key });
    const dup = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }, { idempotencyKey: key }); expect([calls, dup.reusedCompleted, dup.result.decision]).toEqual([1, true, "positive"]);
  });
  it("a DIFFERENT logical submission after a completed one is a new request and is called (the guard is per logical request, not a ban on the customer)", async () => {
    let calls = 0; await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }); resetInFlightForTests(); await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }); expect(calls).toBe(2);
  });
  it("pending-to-completed under ONE logical submission: answered pending, polled again, completed; numbering 1,1,2,2 and exactly one completed outcome", async () => {
    const key = "kyc1:sanctions_screen:88888888-8888-4888-8888-888888888888"; const answers: unknown[] = [{ success: true, result: "pending" }, { success: true, result: "no_match", riskLevel: "low", matches: [], providerReference: "r1" }];
    const run = () => callProvider<unknown>({ operation: "sanctions_screen", call: () => Promise.resolve(answers.shift()), classify: x => fromSanctionsResult(x, "live"), ...base({ idempotencyKey: key }) } as never);
    expect((await run()).result.outcome).toBe("pending"); expect((await run()).result.outcome).toBe("completed"); const rows = await store.attemptsFor("sanctions_screen", key);
    expect(rows.map(x => `${x.attemptNumber}${x.phase[0]}`)).toEqual(["1s", "1f", "2s", "2f"]); expect(rows.filter(x => x.result.outcome === "completed")).toHaveLength(1);
  });
  it("an AMBIGUOUS result is final for its submission: no further attempt, unresolved", async () => {
    let calls = 0; const r = await idCall(() => { calls++; return Promise.resolve({ success: true }); }, { config: cfg({ maxAttempts: 3 }) }); expect([calls, r.result.outcome, r.unresolved]).toEqual([1, "ambiguous", true]);
  });
  it("an interrupted attempt is CLOSED (a finished ambiguous/internal record for the SAME attempt), never repeated; the customer's retry is a NEW submission", async () => {
    const key = "kyc1:identity_lookup:77777777-7777-4777-8777-777777777777";
    await store.recordAttempt({ operation: "identity_lookup", idempotencyKey: key, attemptNumber: 1, phase: "started", subjectUserId: "u1", correlationId: "c0", provider: "vendorx", mode: "live", requestedAt: new Date(nowMs - 10 * 60_000).toISOString(), respondedAt: null, latencyMs: null, timedOut: false, result: makeResult({ operation: "identity_lookup", mode: "live", outcome: "pending" }) });
    let calls = 0; const r = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }); expect([calls, r.result.outcome]).toEqual([0, "ambiguous"]);
    expect((await store.attemptsFor("identity_lookup", key)).map(x => `${x.attemptNumber}${x.phase[0]}`)).toEqual(["1s", "1f"]);
    resetInFlightForTests(); const retry = await idCall(() => { calls++; return Promise.resolve(GOOD_ID); }); expect([calls, retry.result.outcome]).toEqual([1, "completed"]);
  });
  it("liveness and image match are separate operations: separate outcomes; a missing image-match half never clears it and never triggers an extra call", async () => {
    let calls = 0; const counting: KYCProvider = { verifyBVN: async () => GOOD_ID as never, verifyNIN: async () => GOOD_ID as never, verifyLiveness: async () => { calls++; return { success: true, livenessScore: 0.9, matchScore: null, providerReference: "lv" }; } };
    const r = await runLivenessAndMatch(counting, "img", "live", { subjectUserId: "u1", provider: "vendorx", overrides: { store, audit, sleep, now: () => nowMs, config: cfg({ timeoutMs: 5_000, maxAttempts: 3 }) } });
    expect(r.liveness.operation).toBe("liveness"); expect(r.imageMatch.operation).toBe("image_match"); expect(r.liveness.outcome).toBe("completed"); expect(r.imageMatch.outcome).toBe("ambiguous"); expect(satisfiesOperation(r.imageMatch, "image_match")).toBe(false); expect(calls).toBe(1);
    expect(new Set([...byKey().values()].flat().map(x => x.operation))).toEqual(new Set(["liveness"]));
  });
  it("the provider's own idempotency is never assumed: the module documents the limitation and never passes a key to the provider", async () => {
    const fs = await import("node:fs"); const path = await import("node:path"); const src = fs.readFileSync(path.join(__dirname, "../../src/lib/kyc/providerCall.ts"), "utf8");
    expect(src).toMatch(/provider's own idempotency is UNKNOWN/); expect(src).toContain("const p = args.call();");
  });
});

// ───────────── Task 2 (final): retry only after a DEFINITE failure before provider completion; uncertain completion is never blindly retried; history failures fail safe ─────────────
describe("definite failure versus uncertain completion", () => {
  const sanc = (call: () => Promise<unknown>, over: Record<string, unknown> = {}) => callProvider<unknown>({ operation: "sanctions_screen", call, classify: x => fromSanctionsResult(x, "live"), ...base({ config: cfg({ maxAttempts: 3 }), ...over }) } as never);
  it("definite pre-completion failures (cannot connect, refused, not configured) are UNAVAILABLE and are the ONLY retryable failures", async () => {
    for (const msg of ["getaddrinfo ENOTFOUND h", "connect ECONNREFUSED 1.2.3.4:443", "getaddrinfo EAI_AGAIN h"]) { resetInFlightForTests(); let n = 0; const r = await idCall(() => { n++; return Promise.reject(new Error(msg)); }, { config: cfg({ maxAttempts: 3 }), subjectUserId: "u-" + msg }); expect([n, r.result.outcome, r.result.failureClass], msg).toEqual([3, "unavailable", "network"]); }
  });
  it("UNCERTAIN failures (reset connection, socket hang up, generic fetch failure, unknown error) are AMBIGUOUS and are NEVER retried (the provider may have completed and billed)", async () => {
    for (const msg of ["read ECONNRESET", "socket hang up", "fetch failed", "unexpected"]) { resetInFlightForTests(); let n = 0; const r = await idCall(() => { n++; return Promise.reject(new Error(msg)); }, { config: cfg({ maxAttempts: 3 }), subjectUserId: "u-" + msg }); expect([n, r.result.outcome, r.unresolved], msg).toEqual([1, "ambiguous", true]); expect(r.result.decision).toBe("none"); }
  });
  it("the same rule holds for sanctions screening: only a definite connection failure is retried", async () => {
    let a = 0; await sanc(() => { a++; return Promise.reject(new Error("read ECONNRESET")); }); expect(a).toBe(1);
    resetInFlightForTests(); let b = 0; await sanc(() => { b++; return Promise.reject(Object.assign(new Error("x"), { code: "ECONNREFUSED" })); }, { subjectUserId: "u2" }); expect(b).toBe(3);
  });
  it("a provider-reported failure answer (the provider DID answer: success:false / error) is unavailable and is not retried (its billing is unknown)", async () => {
    let n = 0; const r = await sanc(() => { n++; return Promise.resolve({ success: false, result: "error" }); }); expect([n, r.result.outcome]).toEqual([1, "unavailable"]);
  });
  it("a timeout is never retried and is recorded as uncertain even with maxAttempts 3 (uncertain paid call is not repeated)", async () => {
    let n = 0; const r = await idCall(() => { n++; return new Promise(() => undefined); }, { config: cfg({ maxAttempts: 3 }) }); expect([n, r.result.outcome, r.result.failureClass]).toEqual([1, "ambiguous", "timeout"]);
  });
  it("a history that cannot be written makes NO provider call: unavailable/internal, audited, nothing cleared", async () => {
    const broken: ProviderCallStoreLike = { durable: true, checkReady: async () => undefined, recordAttempt: async () => { throw new Error("db down"); }, attemptsFor: async () => [], latestForSubject: async () => null };
    let n = 0; const r = await idCall(() => { n++; return Promise.resolve(GOOD_ID); }, { store: broken }); expect([n, r.result.outcome, r.result.failureClass, r.result.decision]).toEqual([0, "unavailable", "internal", "none"]); expect(actions()).toContain("kyc_provider_history_failed");
  });
  it("a history that cannot be READ makes NO provider call either", async () => {
    const broken: ProviderCallStoreLike = { durable: true, checkReady: async () => undefined, recordAttempt: async () => "recorded", attemptsFor: async () => { throw new Error("db down"); }, latestForSubject: async () => null };
    let n = 0; const r = await idCall(() => { n++; return Promise.resolve(GOOD_ID); }, { store: broken }); expect([n, r.result.outcome]).toEqual([0, "unavailable"]);
  });
  it("losing the FINISHED record after a real answer does not lose or change the answer; it is audited and the unfinished record is later closed as interrupted, not repeated", async () => {
    const inner = new MemoryProviderCallStore(); let writes = 0; const flaky: ProviderCallStoreLike = { durable: true, checkReady: async () => undefined, attemptsFor: (o, k) => inner.attemptsFor(o, k), latestForSubject: (s, o) => inner.latestForSubject(s, o), recordAttempt: async a => { writes++; if (a.phase === "finished") throw new Error("db down"); return inner.recordAttempt(a); } };
    let n = 0; const r = await idCall(() => { n++; return Promise.resolve(GOOD_ID); }, { store: flaky }); expect([n, r.result.outcome, r.result.decision]).toEqual([1, "completed", "positive"]); expect(actions()).toContain("kyc_provider_history_failed"); expect(writes).toBe(2);
    nowMs += 10 * 60_000; resetInFlightForTests(); let m = 0; const again = await idCall(() => { m++; return Promise.resolve(GOOD_ID); }, { store: flaky }); expect([m, again.result.outcome]).toEqual([0, "ambiguous"]);
  });
  it("the identifier KIND (bvn/nin) is passed to the history for identity lookups and nothing else about the input", async () => {
    await runIdentityLookup({ verifyBVN: async () => GOOD_ID, verifyNIN: async () => GOOD_ID } as unknown as KYCProvider, "NIN", "12345678901", "live", { subjectUserId: "u1", provider: "vendorx", overrides: { store, audit, sleep, now: () => nowMs, config: cfg({ timeoutMs: 5_000 }) } });
    const rows = [...(store as unknown as { byKey: Map<string, AttemptRecord[]> }).byKey.values()].flat(); expect(rows.every(x => x.idType === "nin")).toBe(true); expect(JSON.stringify(rows)).not.toMatch(/12345678901/);
  });
});
type ProviderCallStoreLike = { recordAttempt(a: AttemptRecord): Promise<"recorded" | "duplicate">; attemptsFor(o: any, k: string): Promise<AttemptRecord[]>; latestForSubject(s: string, o: any): Promise<AttemptRecord | null> };

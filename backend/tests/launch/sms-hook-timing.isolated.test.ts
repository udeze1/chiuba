import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { handleSendSmsHook, _resetHookDedupeForTests, classifyHookPath } from "../../src/lib/supabaseSmsHook";
import { MemoryHookLedger, BEGIN_TIMEOUT_MS, MARK_TIMEOUT_MS, FINISH_TIMEOUT_MS, CLAIM_LEASE_MS, SENDING_LEASE_MS, LEDGER_TTL_MS, type HookLedger } from "../../src/lib/smsHookLedger";
import { HOOK_PROVIDER_TIMEOUT_MS, HOOK_TOLERANCE_SECONDS } from "../../src/lib/supabaseSmsHook";

// Evidence class: SIMULATED. Synthetic requests, a DUMMY secret, mocked ledger and provider. No network, no database, no SMS.
// Proves: the timing line is accurate and complete for each path, carries nothing sensitive, is absent where a step did not run, and cannot change what the hook answers.
const KEY = Buffer.from("dummy-test-secret-not-real-0123456789"); const SECRET = "v1,whsec_" + KEY.toString("base64"); const NOW = 1_800_000_000;
const PHONE = "2348012345678", OTP = "654321", WID = "webhook-id-SENTINEL-4f7a";
const sign = (body: string, id: string, ts = NOW) => ({ "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": "v1," + crypto.createHmac("sha256", KEY).update(`${id}.${ts}.${body}`).digest("base64") });
const body = JSON.stringify({ user: { phone: PHONE }, sms: { otp: OTP } });
const env = (x: Record<string, string> = {}) => ({ SUPABASE_SEND_SMS_HOOK_SECRET: SECRET, SMS_MOCK_MODE: "true", SMS_OTP_EXPIRY_MINUTES: "10", NODE_ENV: "development", ...x }) as NodeJS.ProcessEnv;
type R = { success: boolean; providerReference: string | null; status: "sent" | "failed"; failedReason: string | null; outcome?: "accepted" | "rejected" | "unknown" };
const accepted: R = { success: true, providerReference: "T-REF-1", status: "sent", failedReason: null, outcome: "accepted" };
const unknown: R = { success: false, providerReference: null, status: "failed", failedReason: "timed out", outcome: "unknown" };
const rejected: R = { success: false, providerReference: null, status: "failed", failedReason: "refused", outcome: "rejected" };
const tick = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
let ledger: MemoryHookLedger; let lines: string[]; let timing: Array<Record<string, any>>; let sent: number;
const lag = (inner: HookLedger, d: { begin?: number; mark?: number; finish?: number }): HookLedger => ({ begin: async (i, o) => { await tick(d.begin ?? 0); return inner.begin(i, o); }, markSending: async (i, o) => { await tick(d.mark ?? 0); return inner.markSending(i, o); }, finish: async (i, o, out, ref) => { await tick(d.finish ?? 0); return inner.finish(i, o, out, ref); } });
const provider = (r: R, ms = 0) => async () => { sent++; if (ms) await tick(ms); return r; };
const call = (id: string, deps: Record<string, unknown> = {}, b = body, hdr = sign(b, id)) => handleSendSmsHook(Buffer.from(b), hdr, { env: env(), now: NOW, ledger, ...deps } as never);
const grab = () => { timing = lines.filter(l => l.startsWith("[SMS_HOOK_TIMING] ")).map(l => JSON.parse(l.slice("[SMS_HOOK_TIMING] ".length))); return timing; };
beforeEach(() => { _resetHookDedupeForTests(); ledger = new MemoryHookLedger(); lines = []; sent = 0; for (const k of ["log", "info", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { lines.push(a.map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ")); }); });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("a successful request", () => {
  it("writes ONE line with every step measured, in order, each within the total", async () => {
    const r = await call(WID, { ledger: lag(ledger, { begin: 30, mark: 20, finish: 10 }), send: provider(accepted, 40) }); expect(r.status).toBe(200);
    const t = grab(); expect(t).toHaveLength(1); const x = t[0];
    expect(x).toMatchObject({ v: 1, status: 200, path: "accepted_sent", role: "leader", ledger: "injected", mock: true });
    expect(x.claim).toMatchObject({ result: "owned", atCap: false }); expect(x.mark).toMatchObject({ result: "ok", atCap: false }); expect(x.provider).toMatchObject({ result: "accepted", atCap: false }); expect(x.finish).toMatchObject({ result: "done", atCap: false });
    expect(x.claim.ms).toBeGreaterThanOrEqual(25); expect(x.mark.ms).toBeGreaterThanOrEqual(15); expect(x.provider.ms).toBeGreaterThanOrEqual(35); expect(x.finish.ms).toBeGreaterThanOrEqual(5);
    expect(x.totalMs).toBeGreaterThanOrEqual(x.claim.ms + x.mark.ms + x.provider.ms + x.finish.ms - 1); expect(typeof x.signatureMs).toBe("number"); expect(x.signatureMs).toBeLessThan(x.totalMs);
    expect(Number.isFinite(Date.parse(x.at))).toBe(true); expect(typeof x.up).toBe("number"); expect(x.n).toBeGreaterThan(0);
  });
  it("uses the per-process ledger label when none is injected, and the sequence number rises", async () => {
    await handleSendSmsHook(Buffer.from(body), sign(body, "a1"), { env: env(), now: NOW, send: provider(accepted) }); await handleSendSmsHook(Buffer.from(body), sign(body, "a2"), { env: env(), now: NOW, send: provider(accepted) });
    const t = grab(); expect(t.map(x => x.ledger)).toEqual(["memory", "memory"]); expect(t[1].n).toBe(t[0].n + 1);
  });
  it("a duplicate after acceptance is labelled as already accepted and has no provider step", async () => {
    await call(WID, { send: provider(accepted) }); await call(WID, { send: provider(accepted) }); const t = grab(); expect(t[1]).toMatchObject({ status: 200, path: "already_accepted", role: "cache" }); expect(t[1].provider).toBeUndefined(); expect(sent).toBe(1);
  });
});

describe("timeouts and failures are told apart", () => {
  it("a ledger that never answers the claim: 503 at the claim cap, claim marked atCap, nothing after it", async () => {
    const hang: HookLedger = { begin: () => new Promise(() => undefined), markSending: async () => "ok", finish: async () => undefined };
    const r = await call(WID, { ledger: hang, send: provider(accepted) }); expect(r.status).toBe(503); expect(sent).toBe(0);
    const x = grab()[0]; expect(x).toMatchObject({ status: 503, path: "ledger_unavailable" }); expect(x.claim).toMatchObject({ result: "unavailable", atCap: true }); expect(x.claim.ms).toBeGreaterThanOrEqual(BEGIN_TIMEOUT_MS); expect(x.mark).toBeUndefined(); expect(x.provider).toBeUndefined(); expect(x.finish).toBeUndefined();
  }, 10000);
  it("a FAST ledger failure is not mistaken for a timeout (atCap false)", async () => {
    const down: HookLedger = { begin: async () => ({ kind: "unavailable" }), markSending: async () => "ok", finish: async () => undefined };
    await call(WID, { ledger: down, send: provider(accepted) }); const x = grab()[0]; expect(x.claim).toMatchObject({ result: "unavailable", atCap: false }); expect(x.claim.ms).toBeLessThan(100);
  });
  it("the send mark that cannot be recorded: 503 before any provider call; the mark step is recorded", async () => {
    const slowMark: HookLedger = { begin: (i, o) => ledger.begin(i, o), markSending: () => new Promise(() => undefined), finish: async () => undefined };
    const r = await call(WID, { ledger: slowMark, send: provider(accepted) }); expect(r.status).toBe(503); expect(sent).toBe(0);
    const x = grab()[0]; expect(x.path).toBe("ledger_unavailable_before_send"); expect(x.mark).toMatchObject({ result: "unavailable", atCap: true }); expect(x.provider).toBeUndefined();
  }, 10000);
  it("a provider that times out (classified unknown): 504, provider step marked atCap when it used its whole cap", async () => {
    const r = await call(WID, { send: async () => { sent++; await tick(HOOK_PROVIDER_TIMEOUT_MS * 0.96); return unknown; } }); expect(r.status).toBe(504);
    const x = grab()[0]; expect(x).toMatchObject({ path: "provider_ambiguous" }); expect(x.provider).toMatchObject({ result: "unknown", atCap: true }); expect(x.finish).toBeDefined();
  }, 10000);
  it("a refusal, a thrown provider and the outcome write that never completes are each recorded truthfully", async () => {
    await call("r1", { send: provider(rejected) }); await call("r2", { send: async () => { sent++; throw new Error("boom"); } });
    const stuck: HookLedger = { begin: (i, o) => ledger.begin(i, o), markSending: (i, o) => ledger.markSending(i, o), finish: () => new Promise(() => undefined) };
    const r3 = await call("r3", { ledger: stuck, send: provider(accepted) }); expect(r3.status).toBe(200);
    const t = grab(); expect(t[0]).toMatchObject({ status: 502, path: "provider_rejected" }); expect(t[0].provider.result).toBe("rejected");
    expect(t[1]).toMatchObject({ status: 504, path: "provider_ambiguous" }); expect(t[1].provider.result).toBe("threw");
    expect(t[2]).toMatchObject({ status: 200, path: "accepted_sent" }); expect(t[2].finish.atCap).toBe(true); expect(t[2].finish.ms).toBeGreaterThanOrEqual(FINISH_TIMEOUT_MS);
  }, 10000);
  it("an ambiguous outcome blocks the next attempt, and that blocked attempt has a claim step and NO provider step", async () => {
    await call(WID, { send: provider(unknown) }); const again = await call(WID, { send: provider(accepted) }); expect(again.status).toBe(504); expect(sent).toBe(1);
    const t = grab(); expect(t[1]).toMatchObject({ status: 504, path: "blocked_unknown_outcome" }); expect(t[1].claim.result).toBe("unknown"); expect(t[1].provider).toBeUndefined(); expect(t[1].mark).toBeUndefined();
  });
  it("a simultaneous duplicate is a FOLLOWER: it records its wait, and has no ledger or provider step of its own", async () => {
    const send = provider(accepted, 60); await Promise.all([call(WID, { send }), call(WID, { send })]); const t = grab(); expect(t).toHaveLength(2); const f = t.find(x => x.role === "follower")!, l = t.find(x => x.role === "leader")!;
    expect(f.followerWaitMs).toBeGreaterThan(30); expect(f.claim).toBeUndefined(); expect(f.provider).toBeUndefined(); expect(l.provider).toBeDefined(); expect(sent).toBe(1);
  });
});

describe("early failures carry only what was measured", () => {
  const keys = (x: Record<string, unknown>) => Object.keys(x).filter(k => ["claim", "mark", "provider", "finish"].includes(k));
  it("a validly signed but invalid payload: 400, signatureMs and totalMs only", async () => {
    const bad = JSON.stringify({ user: { phone: "123" }, sms: { otp: OTP } }); const r = await call("e1", {}, bad, sign(bad, "e1")); expect(r.status).toBe(400);
    const x = grab()[0]; expect(x).toMatchObject({ status: 400, path: "invalid_payload" }); expect(keys(x)).toEqual([]); expect(typeof x.signatureMs).toBe("number"); expect(typeof x.totalMs).toBe("number"); expect(x.role).toBeUndefined(); expect(x.ledger).toBeUndefined();
  });
  it("mock mode in production (503) and a missing expiry setting (500) log no ledger or provider steps", async () => {
    await call("e2", { env: env({ NODE_ENV: "production" }) }); await call("e3", { env: env({ SMS_OTP_EXPIRY_MINUTES: "" }) }); const t = grab();
    expect(t.map(x => [x.status, x.path])).toEqual([[503, "not_active"], [500, "misconfigured"]]); expect(t.every(x => keys(x).length === 0)).toBe(true);
  });
  it("NO line at all for a bad signature, a tampered body, an expired timestamp, a missing body or a missing secret (unauthenticated callers cannot write to the log)", async () => {
    const wrongKey = { ...sign(body, "u1"), "webhook-signature": "v1,AAAA" }; await call("u1", {}, body, wrongKey); await call("u2", {}, JSON.stringify({ user: { phone: "2348099999999" }, sms: { otp: OTP } }), sign(body, "u2"));
    await call("u3", {}, body, sign(body, "u3", NOW - 301)); await handleSendSmsHook(undefined, sign(body, "u4"), { env: env(), now: NOW }); await call("u5", { env: env({ SUPABASE_SEND_SMS_HOOK_SECRET: "" }) });
    expect(grab()).toHaveLength(0);
  });
  it("classification of every path is complete (no unexpected 'other')", () => {
    for (const s of [200, 400, 409, 500, 502, 503, 504]) expect(classifyHookPath(s, {})).not.toBe("other"); expect(classifyHookPath(418, {})).toBe("other");
  });
});

describe("privacy: nothing sensitive is ever logged", () => {
  it("across success, refusal, ambiguity, ledger failure and follower paths, no output contains the phone, code, webhook id, signature, secret, provider reference or an unexpected field", async () => {
    const hdr = sign(body, WID); const sig = hdr["webhook-signature"]; const secretB64 = SECRET.replace(/^v1,whsec_/, "");
    await call(WID, { send: provider(accepted) }); await call(WID, { send: provider(accepted) }); await call("p2", { send: provider(unknown) }); await call("p3", { send: provider(rejected) });
    await call("p4", { ledger: { begin: async () => ({ kind: "unavailable" }), markSending: async () => "ok", finish: async () => undefined } as HookLedger }); const s = provider(accepted, 30); await Promise.all([call("p5", { send: s }), call("p5", { send: s })]);
    const all = lines.join("\n"); for (const bad of [PHONE, PHONE.slice(3), OTP, WID, "SENTINEL", sig, sig.slice(3), secretB64, SECRET, "T-REF-1", "dummy-test-secret", crypto.createHash("sha256").update(WID).digest("hex").slice(0, 16)]) expect(all).not.toContain(bad);
    const allowed = new Set(["v", "at", "n", "up", "status", "path", "mock", "ledger", "role", "totalMs", "signatureMs", "followerWaitMs", "claim", "mark", "provider", "finish"]); const stepKeys = new Set(["ms", "result", "atCap", "reason"]);
    const t = grab(); expect(t.length).toBeGreaterThan(5); for (const x of t) { for (const k of Object.keys(x)) expect(allowed.has(k)).toBe(true); for (const sk of ["claim", "mark", "provider", "finish"]) if (x[sk]) for (const k of Object.keys(x[sk])) expect(stepKeys.has(k)).toBe(true); }
  });
  it("the source of the emitter names no sensitive variable", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/lib/supabaseSmsHook.ts"), "utf8"); const a = src.indexOf("function emitHookTiming"), b = src.indexOf("/** Full handler logic"); const emitter = src.slice(a, b);
    for (const bad of ["phone", "otp", "rawBody", "headers", "hookId", "secret", "signature(?!Ms)", "payload", "email"]) expect(new RegExp(bad, "i").test(emitter)).toBe(false);
  });
});

describe("measurement does not change behaviour", () => {
  it("answers are identical when the logger throws", async () => {
    vi.restoreAllMocks(); vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { if (String(a[0]).startsWith("[SMS_HOOK_TIMING]")) throw new Error("logger broke"); }); vi.spyOn(console, "error").mockImplementation(() => undefined);   // only the timing line fails; the older payload-shape line is not part of this change
    const r = await call(WID, { send: provider(accepted) }); expect(r.status).toBe(200); const r2 = await call("x2", { send: provider(unknown) }); expect(r2.status).toBe(504);
  });
  it("timeouts, leases and the ledger window are exactly the values they were before", () => {
    expect([BEGIN_TIMEOUT_MS, MARK_TIMEOUT_MS, FINISH_TIMEOUT_MS, HOOK_PROVIDER_TIMEOUT_MS, HOOK_TOLERANCE_SECONDS, CLAIM_LEASE_MS, SENDING_LEASE_MS, LEDGER_TTL_MS]).toEqual([600, 400, 300, 3500, 300, 10000, 15000, 360000]);
    const src = fs.readFileSync(path.join(__dirname, "../../src/lib/supabaseSmsHook.ts"), "utf8"); expect(src).toContain("BEGIN_TIMEOUT_MS + 100"); expect(src).toContain("MARK_TIMEOUT_MS + 100"); expect(src).toContain("FINISH_TIMEOUT_MS + 100"); expect(src).toContain("FOLLOWER_WAIT_MS = 4500");
  });
  it("the same request sequence gives the same statuses with the timing line on or its console silenced", async () => {
    const seq = async () => { _resetHookDedupeForTests(); ledger = new MemoryHookLedger(); const out: number[] = []; for (const [id, r] of [["s1", accepted], ["s1", accepted], ["s2", rejected], ["s2", accepted], ["s3", unknown], ["s3", accepted]] as const) out.push((await call(id, { send: provider(r) })).status); return out; };
    const loud = await seq(); vi.restoreAllMocks(); vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); const quiet = await seq(); expect(loud).toEqual(quiet); expect(loud).toEqual([200, 200, 502, 200, 504, 504]);
  });
  it("the added cost is small: well under a millisecond per request on average", async () => {
    const N = 300; vi.restoreAllMocks(); vi.spyOn(console, "log").mockImplementation(() => undefined); const quick = { send: provider(accepted) }; const t0 = performance.now(); for (let i = 0; i < N; i++) await call("perf-" + i, quick); const per = (performance.now() - t0) / N; expect(per).toBeLessThan(5);
    const t1 = performance.now(); for (let i = 0; i < N; i++) JSON.stringify({ v: 1, at: new Date().toISOString(), n: i, up: 1, status: 200, path: "accepted_sent", mock: true, ledger: "memory", role: "leader", totalMs: 1.2, signatureMs: 0.1, claim: { ms: 1, result: "owned", atCap: false }, mark: { ms: 1, result: "ok", atCap: false }, provider: { ms: 1, result: "accepted", atCap: false }, finish: { ms: 1, result: "done", atCap: false } }); expect((performance.now() - t1) / N).toBeLessThan(0.5);
  });
});

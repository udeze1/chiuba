import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { handleSendSmsHook, _resetHookDedupeForTests, defaultHookLedger } from "../../src/lib/supabaseSmsHook";
import { MemoryHookLedger, postgresHookLedger, unconfiguredHookLedger, hashHookId, CLAIM_LEASE_MS, SENDING_LEASE_MS, LEDGER_TTL_MS, type HookLedger } from "../../src/lib/smsHookLedger";

// Evidence class: SIMULATED. Synthetic payloads, a DUMMY secret, faked providers and faked ledgers. No network, no database, no SMS.
// Covers: simultaneous and sequential duplicates, ambiguous provider outcomes (never re-sent), definitive refusals (retry allowed), crashes after the claim and after the call started,
// ledger outages (fail closed), several instances sharing one ledger, lease expiry, mock mode with zero network calls, and the unchanged signature controls.
const KEY = Buffer.from("dummy-test-secret-not-real-0123456789"); const SECRET = "v1,whsec_" + KEY.toString("base64");
const NOW = 1_800_000_000;
const sign = (body: string, id: string, ts = NOW, key = KEY) => ({ "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": "v1," + crypto.createHmac("sha256", key).update(`${id}.${ts}.${body}`).digest("base64") });
const body = JSON.stringify({ user: { phone: "2348012345678" }, sms: { otp: "123456" } });
const env = (x: Record<string, string> = {}) => ({ SUPABASE_SEND_SMS_HOOK_SECRET: SECRET, SMS_MOCK_MODE: "true", SMS_OTP_EXPIRY_MINUTES: "10", NODE_ENV: "development", ...x }) as NodeJS.ProcessEnv;
type R = { success: boolean; providerReference: string | null; status: "sent" | "failed"; failedReason: string | null; outcome?: "accepted" | "rejected" | "unknown" };
const accepted: R = { success: true, providerReference: "T-1", status: "sent", failedReason: null, outcome: "accepted" };
const refused: R = { success: false, providerReference: null, status: "failed", failedReason: "refused", outcome: "rejected" };
const timedOut: R = { success: false, providerReference: null, status: "failed", failedReason: "timed out (the message may still have been accepted)", outcome: "unknown" };
const unclassified: R = { success: false, providerReference: null, status: "failed", failedReason: "something failed" };
const tick = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
let sent: unknown[]; let clock: number; let ledger: MemoryHookLedger;
const call = (id: string, deps: Record<string, unknown> = {}, b = body, hdr = sign(b, id)) => handleSendSmsHook(Buffer.from(b), hdr, { env: env(), now: NOW, ledger, ...deps } as never);
const provider = (results: R[] = [accepted], delayMs = 0) => { let i = 0; return async (p: unknown) => { sent.push(p); if (delayMs) await tick(delayMs); return results[Math.min(i++, results.length - 1)]; }; };
beforeEach(() => { _resetHookDedupeForTests(); sent = []; clock = 1_000_000; ledger = new MemoryHookLedger(() => clock); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("simultaneous and sequential duplicates", () => {
  it("two simultaneous requests with the same id: ONE send, both 200", async () => { const send = provider([accepted], 40); const r = await Promise.all([call("same", { send }), call("same", { send })]); expect(sent).toHaveLength(1); expect(r.map(x => x.status)).toEqual([200, 200]); });
  it("ten simultaneous requests with the same id: ONE send, all 200", async () => { const send = provider([accepted], 40); const r = await Promise.all(Array.from({ length: 10 }, () => call("same", { send }))); expect(sent).toHaveLength(1); expect(r.every(x => x.status === 200)).toBe(true); });
  it("a sequential duplicate after ACCEPTANCE: 200 and no second send", async () => { const send = provider(); await call("seq", { send }); const again = await call("seq", { send }); expect(sent).toHaveLength(1); expect(again.status).toBe(200); expect(ledger.peek("seq")).toBe("ACCEPTED"); });
  it("different ids in parallel are NOT suppressed (even for the same number and code)", async () => { const send = provider([accepted], 20); const r = await Promise.all(["a", "b", "c", "d"].map(id => call(id, { send }))); expect(sent).toHaveLength(4); expect(r.every(x => x.status === 200)).toBe(true); });
  it("the same id, a second instance with its own memory but a SHARED ledger, at the same moment: ONE send in total", async () => {
    vi.resetModules(); const B = await import("../../src/lib/supabaseSmsHook"); const send = provider([accepted], 40);
    const r = await Promise.all([call("x-inst", { send }), (async () => { await tick(5); return B.handleSendSmsHook(Buffer.from(body), sign(body, "x-inst"), { env: env(), now: NOW, ledger, send }); })()]);
    expect(sent).toHaveLength(1); expect(r.map(x => x.status).sort()).toEqual([200, 409]);
  });
  it("a duplicate on another instance AFTER acceptance: 200 and no send (shared ledger)", async () => {
    vi.resetModules(); const B = await import("../../src/lib/supabaseSmsHook"); await call("late", { send: provider() });
    const r = await B.handleSendSmsHook(Buffer.from(body), sign(body, "late"), { env: env(), now: NOW, ledger, send: provider() }); expect(r.status).toBe(200); expect(sent).toHaveLength(1);
  });
});

describe("ambiguous provider outcomes are NEVER re-sent", () => {
  it("accepted-but-timed-out: 504 now, and a retry with the same id is 504 with NO second send (state UNKNOWN)", async () => {
    const send = provider([timedOut, accepted]); const first = await call("amb", { send }); const retry = await call("amb", { send });
    expect([first.status, retry.status]).toEqual([504, 504]); expect(sent).toHaveLength(1); expect(ledger.peek("amb")).toBe("UNKNOWN"); expect(JSON.stringify(first.body)).not.toMatch(/delivered|success/i);
  });
  it("a request that arrives DURING the ambiguous attempt shares its 504 and sends nothing", async () => {
    const send = provider([timedOut], 40); const r = await Promise.all([call("amb2", { send }), call("amb2", { send })]); expect(sent).toHaveLength(1); expect(r.map(x => x.status)).toEqual([504, 504]);
  });
  it("a provider that THROWS is ambiguous (the call may have started): 504, never re-sent", async () => {
    let n = 0; const send = async (p: unknown) => { sent.push(p); if (n++ === 0) throw new Error("boom"); return accepted; };
    const a = await call("thr", { send }); const b = await call("thr", { send }); expect([a.status, b.status]).toEqual([504, 504]); expect(sent).toHaveLength(1);
  });
  it("a failure the adapter did NOT classify is treated as ambiguous: 504, never re-sent", async () => {
    const send = provider([unclassified, accepted]); const a = await call("unc", { send }); const b = await call("unc", { send }); expect([a.status, b.status]).toEqual([504, 504]); expect(sent).toHaveLength(1);
  });
  it("a NEW code request (a new webhook id) after an ambiguous one is a legitimate new send", async () => {
    const send = provider([timedOut, accepted]); await call("old", { send }); const fresh = await call("new", { send }); expect(fresh.status).toBe(200); expect(sent).toHaveLength(2);
  });
  it("neither 504 nor 409 nor 502 nor 503 can trigger a Supabase retry: no retry-after anywhere", () => {
    const route = fs.readFileSync(path.join(__dirname, "../../src/routes/supabaseHooks.ts"), "utf8"); expect(route).not.toMatch(/retry-after|setHeader|\.set\(/i);
    const code = fs.readFileSync(path.join(__dirname, "../../src/lib/supabaseSmsHook.ts"), "utf8").split("\n").filter(l => !/^\s*\/\//.test(l)).join("\n").replace(/\s\/\/ .*$/gm, ""); expect(code).not.toMatch(/retry-after|headers:\s*\{[^}]*retry/i);
  });
});

describe("definitive refusals allow a retry", () => {
  it("refused (502) then retry with the same id: the retry sends and is accepted", async () => { const send = provider([refused, accepted]); const a = await call("ref", { send }); const b = await call("ref", { send }); expect([a.status, b.status]).toEqual([502, 200]); expect(sent).toHaveLength(2); });
  it("two SIMULTANEOUS retries after a refusal: exactly one more send", async () => {
    const send = provider([refused, accepted], 30); expect((await call("ref2", { send })).status).toBe(502); const r = await Promise.all([call("ref2", { send }), call("ref2", { send })]); expect(sent).toHaveLength(2); expect(r.map(x => x.status)).toEqual([200, 200]);
  });
  it("simultaneous requests while the leader is REFUSED share the 502 and send once", async () => { const send = provider([refused], 40); const r = await Promise.all([call("ref3", { send }), call("ref3", { send }), call("ref3", { send })]); expect(sent).toHaveLength(1); expect(r.map(x => x.status)).toEqual([502, 502, 502]); });
  it("no id stays blocked after a refusal (three refusals in a row, then success)", async () => { const send = provider([refused, refused, accepted]); const s = []; for (let i = 0; i < 3; i++) s.push((await call("loop", { send })).status); expect(s).toEqual([502, 502, 200]); });
});

describe("crashes and leases", () => {
  it("a crash AFTER the claim and BEFORE the call (nothing recorded as sending): inside the lease the retry is 409 with no send; after the lease it takes over and sends once", async () => {
    await ledger.begin("crash1", "dead-owner");                                         // the owner died here
    const early = await call("crash1", { send: provider() }); expect(early.status).toBe(409); expect(sent).toHaveLength(0);
    clock += CLAIM_LEASE_MS + 1; const late = await call("crash1", { send: provider() }); expect(late.status).toBe(200); expect(sent).toHaveLength(1);
  });
  it("a crash AFTER the call may have started (SENDING recorded, no outcome): never taken over; inside the lease 409; after it 504 RECONCILIATION_REQUIRED; no send either time", async () => {
    await ledger.begin("crash2", "dead-owner"); expect(await ledger.markSending("crash2", "dead-owner")).toBe("ok");
    const early = await call("crash2", { send: provider() }); expect(early.status).toBe(409);
    clock += SENDING_LEASE_MS + 1; const late = await call("crash2", { send: provider() }); const again = await call("crash2", { send: provider() });
    expect([late.status, again.status]).toEqual([504, 504]); expect(sent).toHaveLength(0); expect(ledger.peek("crash2")).toBe("RECONCILIATION_REQUIRED");
  });
  it("a stale owner whose claim was taken over can no longer start a send (markSending is refused)", async () => {
    await ledger.begin("stale", "owner-A"); clock += CLAIM_LEASE_MS + 1; expect((await ledger.begin("stale", "owner-B")).kind).toBe("owned");
    expect(await ledger.markSending("stale", "owner-A")).toBe("lost"); expect(await ledger.markSending("stale", "owner-B")).toBe("ok");
  });
  it("an owner whose OWN lease expired before it started cannot start either", async () => { await ledger.begin("late-start", "A"); clock += CLAIM_LEASE_MS + 1; expect(await ledger.markSending("late-start", "A")).toBe("lost"); });
  it("a stale owner cannot overwrite the outcome written by someone else", async () => {
    await ledger.begin("fin", "A"); await ledger.markSending("fin", "A"); await ledger.finish("fin", "B", "rejected"); expect(ledger.peek("fin")).toBe("SENDING"); await ledger.finish("fin", "A", "accepted"); expect(ledger.peek("fin")).toBe("ACCEPTED");
  });
  it("entries expire after the ledger window (longer than the 300 s signature tolerance)", async () => { expect(LEDGER_TTL_MS).toBeGreaterThan(300_000); await ledger.begin("exp", "A"); clock += LEDGER_TTL_MS + 1; expect((await ledger.begin("exp", "B")).kind).toBe("owned"); });
  it("a delayed provider answer inside the budget is still accepted once, and a duplicate during the delay is not sent", async () => {
    const send = provider([accepted], 120); const r = await Promise.all([call("slow", { send }), (async () => { await tick(30); return call("slow", { send }); })()]); expect(sent).toHaveLength(1); expect(r.map(x => x.status)).toEqual([200, 200]);
  });
});

describe("ledger outages fail closed", () => {
  const down = (over: Partial<HookLedger> = {}): HookLedger => ({ begin: async () => ({ kind: "unavailable" }), markSending: async () => "unavailable", finish: async () => undefined, ...over });
  it("ledger unreachable before the claim: 503, NOTHING sent (two instances cannot both fall back to memory and both send)", async () => {
    const send = provider(); const r = await Promise.all([call("o1", { send, ledger: down() }), call("o1", { send, ledger: down() })]); expect(r.map(x => x.status)).toEqual([503, 503]); expect(sent).toHaveLength(0);
  });
  it("a ledger call that never answers is cut off by the hook's own budget and fails closed", async () => {
    vi.useFakeTimers(); const hang = down({ begin: () => new Promise(() => undefined) }); const p = call("o2", { send: provider(), ledger: hang }); await vi.advanceTimersByTimeAsync(800); expect((await p).status).toBe(503); expect(sent).toHaveLength(0);
  });
  it("ledger unreachable while recording 'sending': 503 and NOTHING sent (an unrecorded call could be repeated after a crash)", async () => {
    const real = new MemoryHookLedger(() => clock); const r = await call("o3", { send: provider(), ledger: down({ begin: (i, o) => real.begin(i, o) }) }); expect(r.status).toBe(503); expect(sent).toHaveLength(0);
  });
  it("ledger unreachable while recording the OUTCOME: the answer is still truthful (accepted -> 200) and the entry stays SENDING, which reads as 'may have been sent' afterwards", async () => {
    const real = new MemoryHookLedger(() => clock); const flaky = down({ begin: (i, o) => real.begin(i, o), markSending: (i, o) => real.markSending(i, o), finish: () => new Promise(() => undefined) });
    vi.useFakeTimers(); const p = call("o4", { send: provider(), ledger: flaky }); await vi.advanceTimersByTimeAsync(600); expect((await p).status).toBe(200); expect(real.peek("o4")).toBe("SENDING");
    vi.useRealTimers(); clock += SENDING_LEASE_MS + 1; _resetHookDedupeForTests(); const later = await call("o4", { send: provider(), ledger: real }); expect(later.status).toBe(504); expect(sent).toHaveLength(1);
  });
});

describe("the shared (Postgres) ledger wrapper, with a faked rpc", () => {
  const rpcWith = (answers: Record<string, unknown>) => { const calls: Array<{ fn: string; args: Record<string, unknown> }> = []; return { calls, rpc: async (fn: string, args: Record<string, unknown>) => { calls.push({ fn, args }); const a = answers[fn]; if (a instanceof Error) throw a; return { data: a, error: null }; } }; };
  it("maps every documented answer, and sends only a HASH of the id", async () => {
    for (const k of ["owned", "accepted", "in_progress", "unknown"] as const) { const r = rpcWith({ sms_hook_begin: k }); expect((await postgresHookLedger(r.rpc).begin("raw-id", "o")).kind).toBe(k); expect(r.calls[0].args.p_id_hash).toBe(hashHookId("raw-id")); expect(JSON.stringify(r.calls[0].args)).not.toContain("raw-id"); }
    expect(await postgresHookLedger(rpcWith({ sms_hook_mark_sending: true }).rpc).markSending("i", "o")).toBe("ok"); expect(await postgresHookLedger(rpcWith({ sms_hook_mark_sending: false }).rpc).markSending("i", "o")).toBe("lost");
  });
  it("an error, a thrown error, an unexpected value or a timeout is 'unavailable' (never 'owned')", async () => {
    expect((await postgresHookLedger(async () => ({ data: null, error: { message: "x" } })).begin("i", "o")).kind).toBe("unavailable");
    expect((await postgresHookLedger(rpcWith({ sms_hook_begin: new Error("down") }).rpc).begin("i", "o")).kind).toBe("unavailable");
    expect((await postgresHookLedger(rpcWith({ sms_hook_begin: "banana" }).rpc).begin("i", "o")).kind).toBe("unavailable");
    expect(await postgresHookLedger(rpcWith({ sms_hook_mark_sending: null }).rpc).markSending("i", "o")).toBe("unavailable");
    vi.useFakeTimers(); const p = postgresHookLedger(() => new Promise(() => undefined)).begin("i", "o"); await vi.advanceTimersByTimeAsync(700); expect((await p).kind).toBe("unavailable");
  });
  it("finish never throws; the shared ledger is used only for live delivery outside tests, and never in mock mode", async () => {
    await expect(postgresHookLedger(rpcWith({ sms_hook_finish: new Error("x") }).rpc).finish("i", "o", "accepted")).resolves.toBeUndefined();
    const saved = process.env.VITEST; delete process.env.VITEST;
    try { const live = defaultHookLedger(env({ SMS_MOCK_MODE: "false", HOOK_LEDGER: "postgres" })); const explicitMem = defaultHookLedger(env({ SMS_MOCK_MODE: "false", HOOK_LEDGER: "memory" })); const unset = defaultHookLedger(env({ SMS_MOCK_MODE: "false" })); const mock = defaultHookLedger(env({ SMS_MOCK_MODE: "true", HOOK_LEDGER: "postgres" })); expect(live).not.toBe(explicitMem); expect(mock).toBe(explicitMem); expect(unset).toBe(unconfiguredHookLedger); /* live with no explicit choice no longer falls back to memory: it fails closed */ }
    finally { if (saved !== undefined) process.env.VITEST = saved; }
  });
  it("the ledger migration is tracked as exactly ONE migration file, byte-identical to the rehearsed SQL, with a rollback that drops only its own objects", () => {
    const root = path.join(__dirname, "../../../supabase"); const files = fs.readdirSync(path.join(root, "migrations")).filter(f => /sms_hook/i.test(f)); expect(files).toEqual(["20261216100000_sms_hook_deliveries.sql"]);
    const raw = fs.readFileSync(path.join(root, "migrations", files[0])); expect(crypto.createHash("sha256").update(Buffer.from(raw.toString("utf8").replace(/\r\n/g, "\n"))).digest("hex").startsWith("82d7a63633cb75b7")).toBe(true);   // the hash of the file that was rehearsed and then applied (line endings normalised: a Windows checkout may convert them)
    const sql = raw.toString("utf8"); for (const s of ["CLAIMED", "SENDING", "ACCEPTED", "FAILED_DEFINITIVELY", "UNKNOWN", "RECONCILIATION_REQUIRED", "sms_hook_begin", "sms_hook_mark_sending", "sms_hook_finish"]) expect(sql).toContain(s);
    const down = fs.readFileSync(path.join(root, "proposed/20261216100000_sms_hook_deliveries.down.sql"), "utf8"); expect(down).toMatch(/DROP TABLE IF EXISTS public.sms_hook_deliveries/); expect(down.match(/DROP (FUNCTION|TABLE)/g)).toHaveLength(4); expect(down).not.toMatch(/DROP (SCHEMA|DATABASE)|TRUNCATE|DELETE FROM public/i);
  });
});

describe("provider outcome classification (adapter, fetch stubbed, no network)", () => {
  const load = async () => { vi.stubEnv("SMS_MOCK_MODE", "false"); vi.stubEnv("TERMII_API_KEY", "dummy"); vi.stubEnv("TERMII_BASE_URL", "https://termii.invalid.example"); vi.stubEnv("TERMII_SENDER_ID", "TESTSENDER"); vi.resetModules(); return (await import("../../src/lib/notificationProviders")).notificationProviders; };
  const run = async (f: unknown) => { vi.stubGlobal("fetch", f); const p = await load(); return p.sendSMS({ phoneNumber: "08012345678", message: "x" }); };
  const reply = (status: number, b: unknown) => async () => new Response(JSON.stringify(b), { status });
  const netErr = (code: string) => async () => { throw Object.assign(new TypeError("fetch failed"), { cause: { code } }); };
  it("HTTP 200 {code: ok} is ACCEPTED", async () => { const r = await run(reply(200, { code: "ok", message_id: "M1" })); expect(r).toMatchObject({ success: true, outcome: "accepted", providerReference: "M1" }); });
  it("definitive refusals (400, 401, 403, 404, 422) are REJECTED", async () => { for (const s of [400, 401, 403, 404, 422]) expect((await run(reply(s, { message: "no" }))).outcome).toBe("rejected"); });
  it("ambiguous HTTP answers (408, 429, 500, 502, 503, 504, a 200 without code ok, an unreadable 200) are UNKNOWN", async () => {
    for (const s of [408, 429, 500, 502, 503, 504]) expect((await run(reply(s, { message: "x" }))).outcome).toBe("unknown");
    expect((await run(reply(200, { message: "weird" }))).outcome).toBe("unknown"); expect((await run(async () => new Response("<html>", { status: 200 }))).outcome).toBe("unknown");
  });
  it("a timeout is UNKNOWN; a connection reset is UNKNOWN", async () => {
    expect((await run(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); })).outcome).toBe("unknown"); expect((await run(netErr("ECONNRESET"))).outcome).toBe("unknown"); expect((await run(netErr("UND_ERR_SOCKET"))).outcome).toBe("unknown");
  });
  it("errors that prove the request never left (DNS, refused, unreachable, TLS refusal, connect timeout) are REJECTED", async () => { for (const c of ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "UND_ERR_CONNECT_TIMEOUT", "CERT_HAS_EXPIRED"]) expect((await run(netErr(c))).outcome).toBe("rejected"); });
  it("refusals made BEFORE any request (no sender, invalid number) are REJECTED and call nothing", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f); vi.stubEnv("SMS_MOCK_MODE", "false"); vi.stubEnv("TERMII_API_KEY", "dummy"); vi.stubEnv("TERMII_BASE_URL", "https://termii.invalid.example"); vi.stubEnv("TERMII_SENDER_ID", ""); vi.resetModules();
    const p = (await import("../../src/lib/notificationProviders")).notificationProviders; expect((await p.sendSMS({ phoneNumber: "08012345678", message: "x" })).outcome).toBe("rejected");
    vi.stubEnv("TERMII_SENDER_ID", "TESTSENDER"); vi.resetModules(); const p2 = (await import("../../src/lib/notificationProviders")).notificationProviders; expect((await p2.sendSMS({ phoneNumber: "123", message: "x" })).outcome).toBe("rejected"); expect(f).not.toHaveBeenCalled();
  });
  it("end to end: a lost answer (reset) makes the HOOK answer 504 and a retry sends nothing more", async () => {
    let calls = 0; vi.stubGlobal("fetch", async () => { calls++; throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); }); const p = await load();
    const send = (x: Parameters<typeof p.sendSMS>[0]) => p.sendSMS(x); const a = await call("e2e", { send, env: env({ SMS_MOCK_MODE: "false" }) }); const b = await call("e2e", { send, env: env({ SMS_MOCK_MODE: "false" }) });
    expect([a.status, b.status]).toEqual([504, 504]); expect(calls).toBe(1);
  });
  it("end to end: a DNS failure (never transmitted) makes the hook answer 502 and the retry IS allowed to send", async () => {
    let calls = 0; vi.stubGlobal("fetch", async () => { calls++; if (calls === 1) throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } }); return new Response(JSON.stringify({ code: "ok", message_id: "M2" }), { status: 200 }); }); const p = await load();
    const send = (x: Parameters<typeof p.sendSMS>[0]) => p.sendSMS(x); const a = await call("e2e2", { send, env: env({ SMS_MOCK_MODE: "false" }) }); const b = await call("e2e2", { send, env: env({ SMS_MOCK_MODE: "false" }) });
    expect([a.status, b.status]).toEqual([502, 200]); expect(calls).toBe(2);
  });
});

describe("security controls are unchanged", () => {
  it("invalid signature, wrong key, tampered body, tampered code, garbage signature: 401, nothing sent, and the id is not consumed", async () => {
    const send = provider();
    const wrong = await call("s1", { send }, body, sign(body, "s1", NOW, Buffer.from("another-key")));
    const tampered = await call("s2", { send }, JSON.stringify({ user: { phone: "2348099999999" }, sms: { otp: "123456" } }), sign(body, "s2"));
    const code = await call("s3", { send }, JSON.stringify({ user: { phone: "2348012345678" }, sms: { otp: "654321" } }), sign(body, "s3"));
    const garbage = await call("s4", { send }, body, { ...sign(body, "s4"), "webhook-signature": "v1,AAAA" });
    expect([wrong.status, tampered.status, code.status, garbage.status]).toEqual([401, 401, 401, 401]); expect(sent).toHaveLength(0); expect(ledger.peek("s1")).toBeUndefined();
    expect((await call("s1", { send })).status).toBe(200);
  });
  it("expired (301 s) and future (+301 s) timestamps: 401; 299 s still accepted", async () => {
    const send = provider(); const old = await call("t1", { send }, body, sign(body, "t1", NOW - 301)); const fut = await call("t2", { send }, body, sign(body, "t2", NOW + 301)); const edge = await call("t3", { send }, body, sign(body, "t3", NOW - 299));
    expect([old.status, fut.status, edge.status]).toEqual([401, 401, 200]); expect(sent).toHaveLength(1);
  });
  it("missing secret fails closed (500), even for simultaneous calls; invalid phone 400; mock in production 503", async () => {
    const send = provider(); const none = env({ SUPABASE_SEND_SMS_HOOK_SECRET: "" });
    expect((await Promise.all([call("m1", { send, env: none }), call("m1", { send, env: none })])).map(x => x.status)).toEqual([500, 500]);
    const bad = JSON.stringify({ user: { phone: "123" }, sms: { otp: "123456" } }); expect((await call("p1", { send }, bad, sign(bad, "p1"))).status).toBe(400);
    expect((await call("pm", { send, env: env({ NODE_ENV: "production" }) })).status).toBe(503); expect(sent).toHaveLength(0);
  });
  it("mock mode on the REAL provider path makes zero network calls, even for simultaneous duplicates, and uses no shared ledger", async () => {
    const fetchSpy = vi.fn(async () => { throw new Error("network must not be used"); }); vi.stubGlobal("fetch", fetchSpy);
    const r = await Promise.all([handleSendSmsHook(Buffer.from(body), sign(body, "mock-1"), { env: env(), now: NOW }), handleSendSmsHook(Buffer.from(body), sign(body, "mock-1"), { env: env(), now: NOW })]);
    expect(r.every(x => x.status === 200)).toBe(true); expect(fetchSpy).not.toHaveBeenCalled();
  });
  it("a hung leader cannot hold a follower open (bounded wait then 504)", async () => {
    vi.useFakeTimers(); const never = async (p: unknown) => { sent.push(p); return new Promise<R>(() => undefined); };
    const lead = call("hung", { send: never }); const follow = call("hung", { send: never }); await vi.advanceTimersByTimeAsync(4600); expect((await follow).status).toBe(504); expect(sent).toHaveLength(1); void lead;
  });
});

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import http from "node:http";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";

// Evidence class: LOCAL, MOCKED PROVIDER. The REAL hook handler, the REAL Termii email-code client and the REAL route/raw-body path run against a FAKE Termii server on 127.0.0.1 and injected senders.
// Proves: signature handling, which code goes to which address (including Secure Email Change with its reversed field names), refusal of unsupported actions, fail-closed behaviour, no false success,
// no leakage. NOT proven: that the real Supabase payload matches the documentation exactly, that Termii accepts the key and configuration, or that an email arrives. No real call, key or message.

type Hit = { method: string; url: string; body: string };
const server = { hits: [] as Hit[], mode: "ok" as "ok" | "refuse" | "notok" | "http500" | "badjson" | "hang", port: 0, srv: null as unknown as http.Server };
beforeAll(async () => {
  server.srv = http.createServer((req, res) => { let b = ""; req.on("data", d => b += d); req.on("end", () => {
    server.hits.push({ method: req.method ?? "", url: req.url ?? "", body: b });
    if (server.mode === "hang") return; if (server.mode === "http500") { res.writeHead(500); return res.end("boom"); } if (server.mode === "badjson") { res.writeHead(200); return res.end("<html>"); }
    if (server.mode === "refuse") { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ code: "error", message: "Invalid email configuration" })); }
    if (server.mode === "notok") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ code: "fail", message: "Insufficient balance" })); }
    res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ code: "ok", balance: "100", message_id: "EM-1", message: "Successfully Sent", user: "x" })); }); });
  await new Promise<void>(r => server.srv.listen(0, "127.0.0.1", () => r())); server.port = (server.srv.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>(r => { server.srv.closeAllConnections?.(); server.srv.close(() => r()); }));
beforeEach(() => { server.hits = []; server.mode = "ok"; });
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

const KEY = "placeholder-key-not-real", CFG = "cfg-otp-1";
const SECRET = "v1,whsec_" + Buffer.from("email-hook-secret-32-bytes-long!!").toString("base64");
const load = async (extra: Record<string, string> = {}) => {
  const env = { AUTH_EMAIL_MOCK_MODE: "false", TERMII_API_KEY: KEY, TERMII_EMAIL_OTP_CONFIGURATION_ID: CFG, TERMII_BASE_URL: `http://127.0.0.1:${server.port}`, ...extra };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v); vi.resetModules();
  return { prov: await import("../../src/lib/notificationProviders"), hook: await import("../../src/lib/supabaseEmailHook") };
};
let n = 0;
const sign = (body: string, id = `eid-${++n}`, tsOffset = 0) => { const ts = String(Math.floor(Date.now() / 1000) + tsOffset); const sig = crypto.createHmac("sha256", Buffer.from(SECRET.replace(/^v1,whsec_/, ""), "base64")).update(`${id}.${ts}.${body}`).digest("base64"); return { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }; };
const payload = (action: string, over: Record<string, unknown> = {}, user: Record<string, unknown> = {}) => JSON.stringify({ user: { id: "u1", email: "ada@example.com", phone: "2348012345678", ...user }, email_data: { token: "111111", token_hash: "h".repeat(20), redirect_to: "", email_action_type: action, site_url: "https://x", token_new: "", token_hash_new: "", ...over } });
const ENV = { SUPABASE_SEND_EMAIL_HOOK_SECRET: SECRET, AUTH_EMAIL_MOCK_MODE: "false", NODE_ENV: "test" } as unknown as NodeJS.ProcessEnv;
const stub = () => { const sent: { emailAddress: string; code: string }[] = []; const send = async (p: { emailAddress: string; code: string }) => { sent.push({ emailAddress: p.emailAddress, code: p.code }); return { success: true, providerReference: "R", status: "sent" as const, failedReason: null }; }; return { sent, send }; };

describe("signature handling (nothing is sent unless Supabase signed the call)", () => {
  it("accepts a correct signature and sends the code once", async () => {
    const { hook } = await load(); const { sent, send } = stub(); const b = payload("email");
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send })).status).toBe(200); expect(sent).toEqual([{ emailAddress: "ada@example.com", code: "111111" }]);
  });
  it.each([["missing headers", () => ({}), 401], ["tampered body", (b: string) => sign(b + " "), 401], ["stale timestamp", (b: string) => sign(b, "x-stale", -3600), 401], ["future timestamp", (b: string) => sign(b, "x-future", 3600), 401]] as const)("%s -> 401, nothing sent", async (_n, mk, status) => {
    const { hook } = await load(); const { sent, send } = stub(); const b = payload("email");
    expect((await hook.handleSendEmailHook(Buffer.from(b), mk(b) as Record<string, string>, { env: ENV, send })).status).toBe(status); expect(sent).toHaveLength(0);
  });
  it("a missing body, a missing secret and a wrong secret all refuse", async () => {
    const { hook } = await load(); const { sent, send } = stub(); const b = payload("email");
    expect((await hook.handleSendEmailHook(undefined, sign(b), { env: ENV, send })).status).toBe(401);
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: { ...ENV, SUPABASE_SEND_EMAIL_HOOK_SECRET: "" } as NodeJS.ProcessEnv, send })).status).toBe(500);
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: { ...ENV, SUPABASE_SEND_EMAIL_HOOK_SECRET: "v1,whsec_" + Buffer.from("another-secret-another-secret-12").toString("base64") } as NodeJS.ProcessEnv, send })).status).toBe(401); expect(sent).toHaveLength(0);
  });
});

describe("each email action, handled explicitly", () => {
  it.each(["signup", "magiclink", "email", "recovery", "reauthentication"])("%s: Supabase's token goes to user.email, unchanged", async (action) => {
    const { hook } = await load(); const { sent, send } = stub(); const b = payload(action, { token: "482916" });
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send })).status).toBe(200); expect(sent).toEqual([{ emailAddress: "ada@example.com", code: "482916" }]);
  });
  it.each(["invite", "password_changed_notification", "email_changed_notification", "phone_changed_notification", "identity_linked_notification", "mfa_factor_enrolled_notification", "something_new"])("%s is REFUSED (400), never answered with a false success", async (action) => {
    const { hook } = await load(); const { sent, send } = stub(); const b = payload(action); const r = await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send });
    expect(r.status).toBe(400); expect(sent).toHaveLength(0);
  });
});

describe("email change: which code goes to which address", () => {
  const secure = payload("email_change", { token: "100001", token_hash_new: "A".repeat(20), token_new: "200002", token_hash: "B".repeat(20) }, { email: "current@example.com", new_email: "new@example.com" });
  it("Secure Email Change ON (two codes): (token, token_hash_new) -> CURRENT email, (token_new, token_hash) -> NEW email; both messages sent", async () => {
    const { hook } = await load(); const { sent, send } = stub(); expect((await hook.handleSendEmailHook(Buffer.from(secure), sign(secure), { env: ENV, send })).status).toBe(200);
    expect(sent).toHaveLength(2); expect(sent).toContainEqual({ emailAddress: "current@example.com", code: "100001" }); expect(sent).toContainEqual({ emailAddress: "new@example.com", code: "200002" });
  });
  it("Secure Email Change OFF (one code): ONE email, to the NEW address only, whichever of token / token_new carries it", async () => {
    const { hook } = await load();
    for (const over of [{ token: "300003" }, { token: "", token_new: "300003" }]) { const { sent, send } = stub(); const b = payload("email_change", { token_hash: "B".repeat(20), ...over }, { email: "current@example.com", new_email: "new@example.com" });
      expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send })).status).toBe(200); expect(sent).toEqual([{ emailAddress: "new@example.com", code: "300003" }]); }
  });
  it("ambiguous or empty code fields, a missing new address and an undeliverable generated address are refused BEFORE anything is sent", async () => {
    const { hook } = await load();
    const bad = [payload("email_change", { token: "100001", token_new: "200002" }, { new_email: "new@example.com" }),                                  // two lone codes, hashes do not pair: ambiguous
      payload("email_change", { token: "", token_new: "" }, { new_email: "new@example.com" }),                                                            // no code
      payload("email_change", { token: "100001" }, {}),                                                                                                   // no new_email
      payload("email_change", { token: "100001", token_hash_new: "A".repeat(20), token_new: "200002", token_hash: "B".repeat(20) }, { email: "11112223333@chiuba.local", new_email: "new@example.com" }), // secure change with a generated current address: the new address must NOT be mailed alone
      payload("email_change", { token: "100001" }, { new_email: "x@chiuba.local" })];
    for (const b of bad) { const { sent, send } = stub(); expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send })).status).toBe(400); expect(sent).toHaveLength(0); }
  });
  it("a hash is never used as a code: a token_new that is not 6 digits makes the secure pair invalid", async () => {
    const { hook } = await load(); const { sent, send } = stub(); const b = payload("email_change", { token: "100001", token_hash_new: "A".repeat(20), token_new: "B".repeat(20), token_hash: "B".repeat(20) }, { new_email: "new@example.com" });
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send })).status).toBe(400); expect(sent).toHaveLength(0);
  });
});

describe("malformed payloads and generated addresses", () => {
  it.each([["not json", "{nope"], ["no email_data", JSON.stringify({ user: { email: "a@b.co" } })], ["no user", JSON.stringify({ email_data: { email_action_type: "email", token: "123456" } })], ["token not 6 digits", payload("email", { token: "12345" })], ["token with letters", payload("email", { token: "12345a" })], ["bad address", payload("email", {}, { email: "not-an-email" })], ["no address", payload("email", {}, { email: "" })], ["generated address", payload("email", {}, { email: "2348012345678@chiuba.local" })]])("%s -> 400, nothing sent", async (_n, b) => {
    const { hook } = await load(); const { sent, send } = stub(); expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send })).status).toBe(400); expect(sent).toHaveLength(0);
  });
});

describe("no false success; fail closed", () => {
  it("a provider refusal, a throw and a partial failure each answer 502 (never 200)", async () => {
    const { hook } = await load(); const b = payload("email");
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send: async () => ({ success: false, providerReference: null, status: "failed", failedReason: "Insufficient balance" }) })).status).toBe(502);
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send: async () => { throw new Error("boom"); } })).status).toBe(502);
    const sec = payload("email_change", { token: "100001", token_hash_new: "A".repeat(20), token_new: "200002", token_hash: "B".repeat(20) }, { email: "current@example.com", new_email: "new@example.com" });
    const id = "partial-1", calls: string[] = []; let failNew = true;
    const send = async (p: { emailAddress: string }) => { calls.push(p.emailAddress); const ok = !(failNew && p.emailAddress === "new@example.com"); return { success: ok, providerReference: ok ? "R" : null, status: ok ? "sent" as const : "failed" as const, failedReason: ok ? null : "x" }; };
    expect((await hook.handleSendEmailHook(Buffer.from(sec), sign(sec, id), { env: ENV, send })).status).toBe(502); expect(calls.sort()).toEqual(["current@example.com", "new@example.com"]);
    calls.length = 0; failNew = false; expect((await hook.handleSendEmailHook(Buffer.from(sec), sign(sec, id), { env: ENV, send })).status).toBe(200); expect(calls).toEqual(["new@example.com"]);   // the retry sends ONLY the part that failed
  });
  it("a repeated webhook-id after success sends nothing again", async () => {
    const { hook } = await load(); const { sent, send } = stub(); const b = payload("email");
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b, "dup-1"), { env: ENV, send })).status).toBe(200); expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b, "dup-1"), { env: ENV, send })).status).toBe(200); expect(sent).toHaveLength(1);
  });
  it("production + mock -> 503 and nothing sent; development + mock -> 200 with no provider traffic", async () => {
    const { hook } = await load(); const { sent, send } = stub(); const b = payload("email");
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: { ...ENV, AUTH_EMAIL_MOCK_MODE: "true", NODE_ENV: "production" } as NodeJS.ProcessEnv, send })).status).toBe(503);
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: { ...ENV, AUTH_EMAIL_MOCK_MODE: "", NODE_ENV: "production" } as NodeJS.ProcessEnv, send })).status).toBe(503); expect(sent).toHaveLength(0);
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: { ...ENV, AUTH_EMAIL_MOCK_MODE: "true", NODE_ENV: "development" } as NodeJS.ProcessEnv, send })).status).toBe(200);
  });
});

describe("the Termii Email Token client on the wire (fake server)", () => {
  it("POST /api/email/otp/send with exactly api_key, email_address, code (Supabase's) and email_configuration_id", async () => {
    const { prov } = await load(); const r = await prov.notificationProviders.sendAuthEmailCode({ emailAddress: "ada@example.com", code: "482916" });
    expect(r).toMatchObject({ success: true, providerReference: "EM-1" }); expect(server.hits).toHaveLength(1); expect(server.hits[0].method).toBe("POST"); expect(server.hits[0].url).toBe("/api/email/otp/send");
    expect(JSON.parse(server.hits[0].body)).toEqual({ api_key: KEY, email_address: "ada@example.com", code: "482916", email_configuration_id: CFG });
  });
  it.each(["refuse", "notok", "http500", "badjson"] as const)("%s is a failure with an honest reason", async (mode) => {
    server.mode = mode; const { prov } = await load(); const r = await prov.notificationProviders.sendAuthEmailCode({ emailAddress: "ada@example.com", code: "482916" }); expect(r.success).toBe(false); expect(String(r.failedReason)).not.toContain(KEY);
  });
  it("a provider that never answers is cut off inside Supabase's 5-second budget and the hook answers 502", async () => {
    server.mode = "hang"; const { hook } = await load({ TERMII_TIMEOUT_MS: "15000" }); const b = payload("email"); const t0 = Date.now();
    const r = await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV }); expect(r.status).toBe(502); expect(Date.now() - t0).toBeLessThan(4500);
  }, 12000);
  it("missing configuration, an invalid code or address send nothing", async () => {
    let { prov } = await load({ TERMII_EMAIL_OTP_CONFIGURATION_ID: "" }); expect((await prov.notificationProviders.sendAuthEmailCode({ emailAddress: "ada@example.com", code: "482916" })).success).toBe(false);
    vi.resetModules(); ({ prov } = await load()); expect((await prov.notificationProviders.sendAuthEmailCode({ emailAddress: "ada@example.com", code: "48291" })).success).toBe(false); expect((await prov.notificationProviders.sendAuthEmailCode({ emailAddress: "nope", code: "482916" })).success).toBe(false);
    vi.resetModules(); ({ prov } = await load({ TERMII_API_KEY: "" })); expect((await prov.notificationProviders.sendAuthEmailCode({ emailAddress: "ada@example.com", code: "482916" })).success).toBe(false); expect(server.hits).toHaveLength(0);
  });
  it("mock mode (the default) makes no request; it has its OWN switch, separate from the notification-email switch", async () => {
    const { prov } = await load({ AUTH_EMAIL_MOCK_MODE: "true", EMAIL_MOCK_MODE: "false" }); const r = await prov.notificationProviders.sendAuthEmailCode({ emailAddress: "ada@example.com", code: "482916" }); expect(r.providerReference).toMatch(/^AUTHEMAIL-MOCK-/); expect(server.hits).toHaveLength(0);
  });
  it("the environment gate names every missing piece for real authentication email and demands nothing in mock mode", async () => {
    const { missingForRealAuthEmail } = await import("../../src/lib/env"); expect(missingForRealAuthEmail({})).toEqual([]); expect(missingForRealAuthEmail({ AUTH_EMAIL_MOCK_MODE: "true" })).toEqual([]);
    const m = missingForRealAuthEmail({ AUTH_EMAIL_MOCK_MODE: "false" }).join(" | "); for (const k of ["TERMII_API_KEY", "TERMII_BASE_URL", "TERMII_EMAIL_OTP_CONFIGURATION_ID", "SUPABASE_SEND_EMAIL_HOOK_SECRET"]) expect(m).toContain(k);
    expect(missingForRealAuthEmail({ AUTH_EMAIL_MOCK_MODE: "false", TERMII_API_KEY: "k", TERMII_BASE_URL: "https://termii.example", TERMII_EMAIL_OTP_CONFIGURATION_ID: "c", SUPABASE_SEND_EMAIL_HOOK_SECRET: "s" })).toEqual([]);
  });
});

describe("redaction, and the real route over HTTP", () => {
  it("through every failure path the OTP, the key, the secret and the full address never reach logs or answers", async () => {
    const logs: string[] = []; const spies = (["error", "warn", "log"] as const).map(k => vi.spyOn(console, k).mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); }));
    const { hook } = await load({ TERMII_TIMEOUT_MS: "600" }); const answers: string[] = [];
    const b = payload("email", { token: "739104" }, { email: "ada.obi@example.com" });
    for (const mode of ["refuse", "notok", "http500", "badjson", "hang"] as const) { server.mode = mode; answers.push(JSON.stringify(await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV }))); }
    answers.push(JSON.stringify(await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send: async () => { throw new Error("boom"); } })));
    const bad = payload("email", { token: "739104" }, { email: "ada.obi@chiuba.local" }); answers.push(JSON.stringify(await hook.handleSendEmailHook(Buffer.from(bad), sign(bad), { env: ENV })));
    spies.forEach(s => s.mockRestore()); const all = logs.concat(answers).join("\n");
    expect(all).not.toContain("739104"); expect(all).not.toContain(KEY); expect(all).not.toContain(SECRET); expect(all).not.toContain("ada.obi@example.com"); expect(all).toContain("a***@e***.com");
  });
  it("end to end: the real route with the real raw-body capture verifies the signature over the exact bytes and sends once", async () => {
    const { hook } = await load(); vi.stubEnv("SUPABASE_SEND_EMAIL_HOOK_SECRET", SECRET); vi.resetModules();
    const express = (await import("express")).default; const { installGlobalJsonParser } = await import("../../src/lib/bodyParsers"); const routes = (await import("../../src/routes/supabaseHooks")).default;
    const app = express(); installGlobalJsonParser(app); app.use("/hooks", routes); const srv = await new Promise<http.Server>(r => { const s = app.listen(0, "127.0.0.1", () => r(s)); }); const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
    const b = payload("email", { token: "246810" }); const ok = await fetch(base + "/hooks/supabase/send-email", { method: "POST", headers: { "content-type": "application/json", ...sign(b, "http-1") }, body: b });
    expect(ok.status).toBe(200); expect(await ok.json()).toEqual({}); expect(server.hits).toHaveLength(1); expect(JSON.parse(server.hits[0].body)).toMatchObject({ code: "246810", email_address: "ada@example.com" });
    const bad = await fetch(base + "/hooks/supabase/send-email", { method: "POST", headers: { "content-type": "application/json", ...sign(b + " ", "http-2") }, body: b }); expect(bad.status).toBe(401); expect(server.hits).toHaveLength(1);
    srv.closeAllConnections?.(); await new Promise<void>(r => srv.close(() => r())); void hook;
  });
});

describe("the recipient is decided by the hash a code travels with (one pair per call or both in one call)", () => {
  const u = { email: "current@example.com", new_email: "new@example.com" };
  it("(token, token_hash_new) alone goes ONLY to the current address; (token_new, token_hash) alone goes ONLY to the new address; a lone code is never mailed to the other address", async () => {
    const { hook } = await load();
    let r = stub(); let b = payload("email_change", { token: "100001", token_hash_new: "A".repeat(20), token_hash: "", token_new: "" }, u);
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send: r.send })).status).toBe(200); expect(r.sent).toEqual([{ emailAddress: "current@example.com", code: "100001" }]);
    r = stub(); b = payload("email_change", { token: "", token_hash_new: "", token_hash: "B".repeat(20), token_new: "200002" }, u);
    expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send: r.send })).status).toBe(200); expect(r.sent).toEqual([{ emailAddress: "new@example.com", code: "200002" }]);
  });
  it("a code whose hash pairing contradicts itself is refused, never guessed", async () => {
    const { hook } = await load();
    for (const over of [{ token: "100001", token_new: "200002", token_hash_new: "", token_hash: "B".repeat(20) }, { token: "100001", token_hash_new: "", token_hash: "", token_new: "" }, { token: "", token_new: "", token_hash: "B".repeat(20), token_hash_new: "A".repeat(20) }]) {
      const r = stub(); const b = payload("email_change", over, u); expect((await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send: r.send })).status).toBe(400); expect(r.sent).toHaveLength(0);
    }
  });
});

describe("mock mode logs the SHAPE of the real payload (never a value) so live compatibility can be checked without sending", () => {
  it("email: field names, kinds and lengths only; SMS: presence only", async () => {
    const logs: string[] = []; const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { logs.push(a.map(String).join(" ")); });
    const { hook } = await load(); const b = payload("email_change", { token: "739104", token_hash_new: "A".repeat(20), token_new: "482916", token_hash: "B".repeat(20) }, { email: "ada.obi@example.com", new_email: "new.ada@example.com" });
    const r = await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: { ...ENV, AUTH_EMAIL_MOCK_MODE: "true" } as NodeJS.ProcessEnv, send: async () => ({ success: true, providerReference: "M", status: "sent", failedReason: null }) });
    expect(r.status).toBe(200);
    const sms = await import("../../src/lib/supabaseSmsHook"); const sb = JSON.stringify({ user: { phone: "2348012345678", new_phone: "2348099999999" }, sms: { otp: "551122" } }); const ts = String(Math.floor(Date.now() / 1000)); const id = "shape-1";
    const sig = crypto.createHmac("sha256", Buffer.from("local-test-secret-32-bytes-long!!")).update(`${id}.${ts}.${sb}`).digest("base64");
    await sms.handleSendSmsHook(Buffer.from(sb), { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }, { env: { SUPABASE_SEND_SMS_HOOK_SECRET: "v1,whsec_" + Buffer.from("local-test-secret-32-bytes-long!!").toString("base64"), SMS_OTP_EXPIRY_MINUTES: "10", SMS_MOCK_MODE: "true", NODE_ENV: "development" } as NodeJS.ProcessEnv, send: async () => ({ success: true, providerReference: "M", status: "sent", failedReason: null }) });
    spy.mockRestore(); const all = logs.join("\n");
    expect(all).toContain("payload shape"); expect(all).toContain('"token":"six digits"'); expect(all).toContain('"token_hash_new":"string(20)"'); expect(all).toContain('"new_phone":"present"');
    for (const secret of ["739104", "482916", "551122", "ada.obi@example.com", "new.ada@example.com", "2348012345678", "2348099999999", "A".repeat(20), "B".repeat(20)]) expect(all, secret).not.toContain(secret);
  });
  it("live mode logs no shape at all", async () => {
    const logs: string[] = []; const spy = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); });
    const { hook } = await load(); const b = payload("email"); await hook.handleSendEmailHook(Buffer.from(b), sign(b), { env: ENV, send: async () => ({ success: true, providerReference: "M", status: "sent", failedReason: null }) }); spy.mockRestore(); expect(logs.join("")).not.toContain("payload shape");
  });
});

// Regression: the address check once lost its backslashes (`[^s@]` and an unescaped dot), which refused every address containing the letter "s" and accepted a missing dot.
describe("authentication email address validation (real mode, fake Termii server)", () => {
  const VALID = ["ada@example.com", "chisom@gmail.com", "ngozi.s@example.com", "samuel@sample.org", "s@s.ss", "stella+test@mail.school.ng", "okafor_s@outlook.com", "UPPER.Case@Example.COM", "o'brien@example.com"];
  const INVALID = ["", "plain", "no-at-sign.com", "missing@tld", "missing@.com", "@example.com", "spaces in@example.com", "ada@exa mple.com", "ada@@example.com", "ada@example", "ada@example.com\n", " ada@example.com", "ada@example.com ", "a@b@c.com"];
  it.each(VALID)("sends for the valid address %s", async (addr) => {
    const { prov } = await load(); const r = await prov.notificationProviders.sendAuthEmailCode({ emailAddress: addr, code: "482916" });
    expect(r.success, addr).toBe(true); expect(server.hits).toHaveLength(1); expect(JSON.parse(server.hits[0].body).email_address).toBe(addr);
  });
  it.each(INVALID)("refuses the invalid address %j and sends nothing", async (addr) => {
    const { prov } = await load(); const r = await prov.notificationProviders.sendAuthEmailCode({ emailAddress: addr, code: "482916" });
    expect(r.success).toBe(false); expect(r.failedReason).toMatch(/not valid/); expect(server.hits).toHaveLength(0);
  });
  it("refuses an address longer than 254 characters", async () => {
    const { prov } = await load(); const long = "s".repeat(250) + "@e.co";
    expect((await prov.notificationProviders.sendAuthEmailCode({ emailAddress: long, code: "482916" })).success).toBe(false); expect(server.hits).toHaveLength(0);
  });
});

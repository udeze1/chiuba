import { describe, it, expect, vi, beforeAll, afterAll, beforeEach, afterEach } from "vitest";
import http from "node:http";
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";

// Evidence class: LOCAL WIRE TEST. The REAL provider code (lib/notificationProviders.ts, lib/supabaseSmsHook.ts, lib/notificationQueue.ts sendViaChannel) makes REAL HTTP requests to a fake Termii
// server on 127.0.0.1 (TERMII_BASE_URL). Proves what CHiUBA puts on the wire, how it reads answers, and how it fails. NOT proven: that the real Termii accepts the sender ID, the account has credit,
// the DND route is active, or that a handset receives anything. No real message is sent and no real key is used (the key below is a placeholder).

type Hit = { method: string; url: string; headers: http.IncomingHttpHeaders; body: string };
const server = { hits: [] as Hit[], mode: "ok" as "ok" | "refuse" | "http500" | "badjson" | "hang" | "notok", port: 0, srv: null as unknown as http.Server };
beforeAll(async () => {
  server.srv = http.createServer((req, res) => {
    let body = ""; req.on("data", d => body += d); req.on("end", () => {
      server.hits.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      if (server.mode === "hang") return;                                                    // never answers
      if (req.url?.startsWith("/api/sms/inbox")) { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify([{ status: "DELIVERED" }])); }
      if (server.mode === "http500") { res.writeHead(500); return res.end("boom"); }
      if (server.mode === "badjson") { res.writeHead(200); return res.end("<html>not json</html>"); }
      if (server.mode === "refuse") { res.writeHead(400, { "content-type": "application/json" }); return res.end(JSON.stringify({ code: "error", message: "Invalid sender id" })); }
      if (server.mode === "notok") { res.writeHead(200, { "content-type": "application/json" }); return res.end(JSON.stringify({ code: "fail", message: "Insufficient balance" })); }
      res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ code: "ok", message_id: "TM-123", message: "Successfully Sent", balance: 100, user: "x" }));
    });
  });
  await new Promise<void>(r => server.srv.listen(0, "127.0.0.1", () => r())); server.port = (server.srv.address() as AddressInfo).port;
});
afterAll(() => new Promise<void>(r => { server.srv.closeAllConnections?.(); server.srv.close(() => r()); }));
beforeEach(() => { server.hits = []; server.mode = "ok"; });
afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

const KEY = "placeholder-key-not-real";
const load = async (extra: Record<string, string> = {}) => {
  const env = { SMS_MOCK_MODE: "false", TERMII_API_KEY: KEY, TERMII_SENDER_ID: "CHiUBA", TERMII_BASE_URL: `http://127.0.0.1:${server.port}`, ...extra };
  for (const [k, v] of Object.entries(env)) vi.stubEnv(k, v);
  vi.resetModules(); return await import("../../src/lib/notificationProviders");
};

describe("what goes on the wire", () => {
  it("POST /api/sms/send, JSON body with the api key, the international number, the sender, the text, type plain and the DND route", async () => {
    const m = await load(); const r = await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "hello" });
    expect(r).toMatchObject({ success: true, status: "sent", providerReference: "TM-123", failedReason: null }); expect(server.hits).toHaveLength(1);
    const h = server.hits[0]; expect(h.method).toBe("POST"); expect(h.url).toBe("/api/sms/send"); expect(String(h.headers["content-type"])).toContain("application/json");
    expect(JSON.parse(h.body)).toEqual({ api_key: KEY, to: "2348012345678", from: "CHiUBA", sms: "hello", type: "plain", channel: "dnd" });
  });
  it.each([["08012345678", "2348012345678"], ["+2348012345678", "2348012345678"], ["2348012345678", "2348012345678"]])("number %s is sent as %s", async (given, wire) => {
    const m = await load(); await m.notificationProviders.sendSMS({ phoneNumber: given, message: "x" }); expect(JSON.parse(server.hits[0].body).to).toBe(wire);
  });
  it("TERMII_SMS_CHANNEL overrides the route; the default is the transactional (dnd) route", async () => {
    const m = await load({ TERMII_SMS_CHANNEL: "generic" }); await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" }); expect(JSON.parse(server.hits[0].body).channel).toBe("generic");
  });
  it("delivery status: GET /api/sms/inbox with the message id; DELIVERED is read as delivered, and send success is NOT delivery", async () => {
    const m = await load(); const s = await m.notificationProviders.getSMSDeliveryStatus("TM-123");
    expect(s.status).toBe("delivered"); expect(server.hits[0].method).toBe("GET"); expect(server.hits[0].url).toContain("/api/sms/inbox?"); expect(server.hits[0].url).toContain("message_id=TM-123");
  });
  it("mock mode (the default) makes no request at all", async () => {
    const m = await load({ SMS_MOCK_MODE: "true" }); const r = await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" }); expect(r.providerReference).toMatch(/^SMS-MOCK-/); expect(server.hits).toHaveLength(0);
  });
  it("a missing sender ID sends nothing (fail closed, actionable reason)", async () => {
    const m = await load({ TERMII_SENDER_ID: "" }); const r = await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" }); expect(r.success).toBe(false); expect(r.failedReason).toMatch(/SENDER_ID/); expect(server.hits).toHaveLength(0);
  });
});

describe("how answers and failures are read", () => {
  it.each([["refuse", /Invalid sender id/], ["notok", /Insufficient balance/], ["http500", /HTTP 500/], ["badjson", /HTTP 200/]] as const)("%s is a FAILURE with an honest reason, never success", async (mode, re) => {
    server.mode = mode; const m = await load(); const r = await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" });
    expect(r.success).toBe(false); expect(r.status).toBe("failed"); expect(r.providerReference).toBeNull(); expect(String(r.failedReason)).toMatch(re); expect(String(r.failedReason)).not.toContain(KEY);
  });
  it("a provider that never answers is cut off at the timeout (not a hang) and the reason says the message may still have been accepted", async () => {
    server.mode = "hang"; const m = await load({ TERMII_TIMEOUT_MS: "600" }); const t0 = Date.now(); const r = await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" });
    expect(Date.now() - t0).toBeLessThan(3000); expect(r.success).toBe(false); expect(String(r.failedReason)).toMatch(/timed out after 600 ms.*may still have been accepted/);
  });
  it("the timeout has a safe default and ignores nonsense settings", async () => {
    const m = await load(); expect(m.termiiTimeoutMs({})).toBe(4000); expect(m.termiiTimeoutMs({ TERMII_TIMEOUT_MS: "5" } as never)).toBe(4000); expect(m.termiiTimeoutMs({ TERMII_TIMEOUT_MS: "abc" } as never)).toBe(4000); expect(m.termiiTimeoutMs({ TERMII_TIMEOUT_MS: "9000" } as never)).toBe(9000);
  });
  it("a delivery-status call that hangs ends as 'unknown', never 'delivered'", async () => {
    server.mode = "hang"; const m = await load({ TERMII_TIMEOUT_MS: "600" }); expect((await m.notificationProviders.getSMSDeliveryStatus("TM-1")).status).toBe("unknown");
  });
});

describe("the Supabase Send-SMS hook, end to end, to the fake Termii", () => {
  const SECRET = "v1,whsec_" + Buffer.from("local-test-secret-32-bytes-long!!").toString("base64");
  const sign = (body: string) => { const id = "msg_1", ts = String(Math.floor(Date.now() / 1000)); const sig = crypto.createHmac("sha256", Buffer.from(SECRET.replace(/^v1,whsec_/, ""), "base64")).update(`${id}.${ts}.${body}`).digest("base64"); return { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }; };
  const payload = JSON.stringify({ user: { phone: "2348012345678" }, sms: { otp: "482916" } });
  const hookEnv = { SUPABASE_SEND_SMS_HOOK_SECRET: SECRET, SMS_OTP_EXPIRY_MINUTES: "10" };
  it("a signed request sends exactly one SMS containing the code and the real expiry to the right number", async () => {
    await load(hookEnv); const { handleSendSmsHook } = await import("../../src/lib/supabaseSmsHook");
    const out = await handleSendSmsHook(Buffer.from(payload), sign(payload), { env: { ...process.env, ...hookEnv } as NodeJS.ProcessEnv });
    expect(out.status).toBe(200); expect(server.hits).toHaveLength(1); const sent = JSON.parse(server.hits[0].body); expect(sent.to).toBe("2348012345678"); expect(sent.sms).toContain("482916"); expect(sent.sms).toContain("10 minutes"); expect(sent.sms.length).toBeLessThanOrEqual(160); expect(/^[\x20-\x7e]*$/.test(sent.sms)).toBe(true);
  });
  it("an unsigned, wrongly signed or stale request sends NOTHING", async () => {
    await load(hookEnv); const { handleSendSmsHook } = await import("../../src/lib/supabaseSmsHook"); const env = { ...process.env, ...hookEnv } as NodeJS.ProcessEnv;
    expect((await handleSendSmsHook(Buffer.from(payload), {}, { env })).status).toBe(401);
    expect((await handleSendSmsHook(Buffer.from(payload), sign(payload + " "), { env })).status).toBe(401);
    expect((await handleSendSmsHook(Buffer.from(payload), sign(payload), { env, now: Math.floor(Date.now() / 1000) + 3600 })).status).toBe(401); expect(server.hits).toHaveLength(0);
  });
  it("Termii refusing, timing out, or the provider THROWING all answer 502 to Supabase (the process is not crashed) and never print the code", async () => {
    const logs: string[] = []; const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logs.push(a.join(" ")); });
    server.mode = "refuse"; await load(hookEnv); let { handleSendSmsHook } = await import("../../src/lib/supabaseSmsHook"); const env = { ...process.env, ...hookEnv } as NodeJS.ProcessEnv;
    expect((await handleSendSmsHook(Buffer.from(payload), sign(payload), { env })).status).toBe(502);
    server.mode = "hang"; await load({ ...hookEnv, TERMII_TIMEOUT_MS: "600" }); ({ handleSendSmsHook } = await import("../../src/lib/supabaseSmsHook")); expect((await handleSendSmsHook(Buffer.from(payload), sign(payload), { env })).status).toBe(502);
    const out = await handleSendSmsHook(Buffer.from(payload), sign(payload), { env, send: async () => { throw new Error("TERMII_API_KEY is not set"); } }); expect(out.status).toBe(502);
    spy.mockRestore(); expect(logs.join("\n")).not.toContain("482916");
  });
  it("without the hook secret or the expiry setting the hook refuses to send (fail closed)", async () => {
    await load(); const { handleSendSmsHook } = await import("../../src/lib/supabaseSmsHook");
    expect((await handleSendSmsHook(Buffer.from(payload), sign(payload), { env: { ...process.env, SUPABASE_SEND_SMS_HOOK_SECRET: "", SMS_OTP_EXPIRY_MINUTES: "10" } as NodeJS.ProcessEnv })).status).toBe(500);
    expect((await handleSendSmsHook(Buffer.from(payload), sign(payload), { env: { ...process.env, SUPABASE_SEND_SMS_HOOK_SECRET: SECRET, SMS_OTP_EXPIRY_MINUTES: "" } as NodeJS.ProcessEnv })).status).toBe(500); expect(server.hits).toHaveLength(0);
  });
});

describe("SMS and push stay separate in the notification queue", () => {
  it("channel sms reaches Termii exactly once; channel push never touches Termii; a money amount is never put in an SMS", async () => {
    await load(); const { sendViaChannel } = await import("../../src/lib/notificationQueue");
    const sms = await sendViaChannel("sms", "08012345678", "Your CHiUBA group payout is ready.", "n1"); expect(sms.success).toBe(true); expect(server.hits).toHaveLength(1);
    const push = await sendViaChannel("push", "ExponentPushToken[local-test]", "Hello", "n1"); expect(server.hits).toHaveLength(1); expect(push.providerReference ?? "").not.toContain("TM-");
    server.hits = []; await sendViaChannel("sms", "08012345678", "You received ₦25,000 from Ada", "n2"); expect(JSON.parse(server.hits[0].body).sms).not.toMatch(/25,000|₦/);
  });
  it("an unknown channel is a failure, not a silent fallback to SMS", async () => {
    await load(); const { sendViaChannel } = await import("../../src/lib/notificationQueue"); const r = await sendViaChannel("pigeon", "x", "m", "n3"); expect(r.success).toBe(false); expect(server.hits).toHaveLength(0);
  });
});

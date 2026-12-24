import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import crypto from "node:crypto";
import { verifyStandardWebhook, handleSendSmsHook, _resetHookDedupeForTests } from "../../src/lib/supabaseSmsHook";
beforeEach(() => _resetHookDedupeForTests());   // these tests reuse one webhook id on purpose; the hook remembers delivered ids (see termii-local-server for that behaviour)
import { buildOtpMessage } from "../../src/lib/otpMessages";

// Termii integration, no network and no real SMS: the Supabase "Send SMS" hook (signature, validation, failure handling) and the Termii provider with fetch stubbed.
const KEY = crypto.randomBytes(24); const SECRET = "v1,whsec_" + KEY.toString("base64");
const sign = (body: string, id = "msg_1", ts = Math.floor(Date.now() / 1000)) => ({ "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": "v1," + crypto.createHmac("sha256", KEY).update(`${id}.${ts}.${body}`).digest("base64") });
const body = JSON.stringify({ user: { id: "u1", phone: "2348012345678" }, sms: { otp: "123456" } });
const env = { SUPABASE_SEND_SMS_HOOK_SECRET: SECRET, SMS_OTP_EXPIRY_MINUTES: "10" } as NodeJS.ProcessEnv;
const ok = async () => ({ success: true, providerReference: "T-1", status: "sent" as const, failedReason: null });
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.resetModules(); });

describe("hook signature (Standard Webhooks)", () => {
  it("accepts a correct signature", () => expect(verifyStandardWebhook(body, sign(body), SECRET)).toBe(true));
  it("refuses a tampered body, a wrong secret, missing headers, a stale timestamp and a garbage signature", () => {
    expect(verifyStandardWebhook(body.replace("123456", "654321"), sign(body), SECRET)).toBe(false);
    expect(verifyStandardWebhook(body, sign(body), "v1,whsec_" + crypto.randomBytes(24).toString("base64"))).toBe(false);
    expect(verifyStandardWebhook(body, {}, SECRET)).toBe(false);
    expect(verifyStandardWebhook(body, sign(body, "m", Math.floor(Date.now() / 1000) - 3600), SECRET)).toBe(false);
    expect(verifyStandardWebhook(body, { ...sign(body), "webhook-signature": "v1,AAAA" }, SECRET)).toBe(false);
    expect(verifyStandardWebhook(body, sign(body), "")).toBe(false);
  });
});

describe("hook handler: sends only a verified, well-formed request", () => {
  it("sends the code to the phone through the provider and answers 200", async () => {
    const send = vi.fn(ok); const r = await handleSendSmsHook(Buffer.from(body), sign(body), { send, env });
    expect(r.status).toBe(200); expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({ phoneNumber: "+2348012345678", message: buildOtpMessage({ code: "123456", expiryMinutes: 10 }), timeoutMs: 3500 });
  });
  it("sends NOTHING for a bad signature, an unconfigured secret, or a missing body", async () => {
    const send = vi.fn(ok);
    expect((await handleSendSmsHook(Buffer.from(body), { ...sign(body), "webhook-signature": "v1,AAAA" }, { send, env })).status).toBe(401);
    expect((await handleSendSmsHook(Buffer.from(body), sign(body), { send, env: { ...env, SUPABASE_SEND_SMS_HOOK_SECRET: undefined } })).status).toBe(500);
    expect((await handleSendSmsHook(undefined, sign(body), { send, env })).status).toBe(401);
    expect(send).not.toHaveBeenCalled();
  });
  it("rejects a non-Nigerian number, a malformed code and malformed JSON without sending", async () => {
    const send = vi.fn(ok);
    for (const b of [JSON.stringify({ user: { phone: "14155550123" }, sms: { otp: "123456" } }), JSON.stringify({ user: { phone: "2348012345678" }, sms: { otp: "12ab56" } }), JSON.stringify({ user: {}, sms: {} }), "{not json"]) {
      expect((await handleSendSmsHook(Buffer.from(b), sign(b), { send, env })).status).toBe(400);
    }
    expect(send).not.toHaveBeenCalled();
  });
  it("refuses to state an expiry it was not told (SMS_OTP_EXPIRY_MINUTES unset or invalid)", async () => {
    const send = vi.fn(ok);
    for (const v of [undefined, "", "0", "abc"]) expect((await handleSendSmsHook(Buffer.from(body), sign(body), { send, env: { ...env, SMS_OTP_EXPIRY_MINUTES: v } })).status).toBe(500);
    expect(send).not.toHaveBeenCalled();
  });
  it("reports a provider failure as an error (never a silent success), without leaking the code", async () => {
    const r = await handleSendSmsHook(Buffer.from(body), sign(body), { send: async () => ({ success: false, providerReference: null, status: "failed", failedReason: "insufficient balance 123456", outcome: "rejected" as const }), env });
    expect(r.status).toBe(502); expect(JSON.stringify(r.body)).not.toContain("123456"); expect(JSON.stringify(r.body)).not.toMatch(/balance/);
  });
});

describe("Termii provider (fetch stubbed)", () => {
  const load = async (e: Record<string, string>) => { for (const [k, v] of Object.entries(e)) vi.stubEnv(k, v); vi.resetModules(); return (await import("../../src/lib/notificationProviders")); };
  it("mock mode (default) never calls the network", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f); const m = await load({ SMS_MOCK_MODE: "true" });
    const r = await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" }); expect(r.providerReference).toMatch(/^SMS-MOCK-/); expect(f).not.toHaveBeenCalled();
    expect((await m.notificationProviders.getSMSDeliveryStatus("SMS-MOCK-1")).status).toBe("unknown");
  });
  it("live mode without a sender ID fails closed and calls nothing", async () => {
    const f = vi.fn(); vi.stubGlobal("fetch", f); const m = await load({ SMS_MOCK_MODE: "false", TERMII_API_KEY: "k", TERMII_SENDER_ID: "" });
    const r = await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" }); expect(r.success).toBe(false); expect(r.failedReason).toMatch(/SENDER_ID/); expect(f).not.toHaveBeenCalled();
  });
  it("live mode sends one request with the international number and the configured sender, and returns the Termii message id as ACCEPTANCE", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ code: "ok", message_id: "M-9", message: "Successfully Sent" }), { status: 200 })); vi.stubGlobal("fetch", f);
    const m = await load({ SMS_MOCK_MODE: "false", TERMII_API_KEY: "secret-key", TERMII_BASE_URL: "https://api.ng.termii.example", TERMII_SENDER_ID: "TESTSENDER" });
    const r = await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "hello" });
    expect(r).toMatchObject({ success: true, status: "sent", providerReference: "M-9" }); expect(f).toHaveBeenCalledTimes(1);
    const sent = JSON.parse((f.mock.calls[0] as unknown as [string, { body: string }])[1].body); expect(sent).toMatchObject({ to: "2348012345678", from: "TESTSENDER", sms: "hello", channel: "dnd" });
  });
  it("a provider refusal, an HTTP error and a network error are all reported as failures", async () => {
    const m = await load({ SMS_MOCK_MODE: "false", TERMII_API_KEY: "k", TERMII_BASE_URL: "https://api.ng.termii.example", TERMII_SENDER_ID: "TESTSENDER" });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ code: "error", message: "Invalid sender" }), { status: 400 }))); expect((await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" })).failedReason).toBe("Invalid sender");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNRESET"); })); expect((await m.notificationProviders.sendSMS({ phoneNumber: "08012345678", message: "x" })).success).toBe(false);
  });
  it("delivery status maps Termii's report and treats a missing report as unknown, never delivered", async () => {
    const m = await load({ SMS_MOCK_MODE: "false", TERMII_API_KEY: "k", TERMII_BASE_URL: "https://api.ng.termii.example", TERMII_SENDER_ID: "TESTSENDER" });
    const reply = (rows: unknown) => vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(rows), { status: 200 })));
    reply([{ status: "DELIVERED" }]); expect((await m.notificationProviders.getSMSDeliveryStatus("M")).status).toBe("delivered");
    reply([{ status: "Message Failed" }]); expect((await m.notificationProviders.getSMSDeliveryStatus("M")).status).toBe("failed");
    reply([{ status: "Undelivered" }]); expect((await m.notificationProviders.getSMSDeliveryStatus("M")).status).toBe("failed");
    reply([]); expect((await m.notificationProviders.getSMSDeliveryStatus("M")).status).toBe("unknown");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("x"); })); expect((await m.notificationProviders.getSMSDeliveryStatus("M")).status).toBe("unknown");
  });
});

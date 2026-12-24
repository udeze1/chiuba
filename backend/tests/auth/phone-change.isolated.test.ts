import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { MemDb, fakeToken } from "../helpers/memDb";

// VERIFIED PHONE-NUMBER CHANGE: the real /auth/phone-change/* routes with the real gates (session, bound device, PIN verified this session) and the real lockout/allowances. The one
// database step (complete_phone_change) is replaced by a stand-in that mirrors the SQL migration's rules; the SQL itself is verified separately against Chiuba-dev (see the ledger).
// SIMULATED: no SMS is sent. The real Supabase phone_change delivery to the NEW number is UNVERIFIED (see the "real path" tests, which only prove we refuse it unless switched on).
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";
process.env.SUPABASE_URL = "https://example.invalid"; process.env.SUPABASE_SERVICE_ROLE_KEY = "svc";

const h = vi.hoisted(() => ({ events: [] as { eventType: string }[], audits: [] as { action: string; metadata?: Record<string, unknown> }[], sms: [] as { phoneNumber: string; message: string }[],
  authUpdates: [] as { id: string; attrs: Record<string, unknown> }[], device: { device_id: "dev-1" } as { device_id: string } | null, rpcFails: false }));
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb }));

vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb");
  mem.db = new MemDb(); mem.db.unique.account_pins = [["user_id"]];
  mem.db.partialUnique.phone_change_requests = (all, row) => all.some(r => r.new_phone === row.new_phone && (r.status === "pending" || r.status === "confirmed"));
  const COOLDOWN = 24 * 3600_000;
  const rpc = async (fn: string, a: { p_request_id: string; p_user_id: string }) => {
    if (fn !== "complete_phone_change") return { data: null, error: null };
    if (h.rpcFails) return { data: null, error: { message: "boom" } };
    const reqs = mem.db.rows("phone_change_requests"); const r = reqs.find(x => x.id === a.p_request_id && x.user_id === a.p_user_id);
    if (!r) return { data: { outcome: "not_found" }, error: null };
    if (r.status === "completed") return { data: { outcome: "already_completed" }, error: null };
    if (r.status !== "confirmed") return { data: { outcome: "not_confirmed" }, error: null };
    const recent = reqs.find(x => x.user_id === a.p_user_id && x.status === "completed" && Date.now() - new Date(String(x.completed_at)).getTime() < COOLDOWN);
    if (recent) return { data: { outcome: "cooldown" }, error: null };
    if (mem.db.rows("users").some(u => u.phone_number === r.new_phone && u.id !== a.p_user_id)) return { data: { outcome: "unavailable" }, error: null };
    for (const t of ["users", "profiles"]) for (const row of mem.db.rows(t)) if ((row.id ?? row.user_id) === a.p_user_id) row.phone_number = r.new_phone;
    mem.db.rows("devices").filter(d => d.user_id === a.p_user_id && d.is_bound).forEach(d => { d.activation_kind = "replacement"; d.activated_at = new Date().toISOString(); });
    r.status = "completed"; r.completed_at = new Date().toISOString();
    mem.db.rows("audit_logs").push({ action: "phone_changed", user_id: a.p_user_id });
    return { data: { outcome: "completed" }, error: null };
  };
  return { supabase: { from: (t: string) => mem.db.from(t), rpc, auth: { admin: { getUserById: async () => ({ data: { user: { email: "2348031230001@chiuba.local" } } }), updateUserById: async (id: string, attrs: Record<string, unknown>) => { h.authUpdates.push({ id, attrs }); return { error: null }; } } } }, createAuthClient: () => ({}) };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = req.headers["x-user"] ?? "u1"; next(); } }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: unknown, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => (h.device ? next() : res.status(403).json({ code: "DEVICE_NOT_BOUND" })) }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: unknown, _r: unknown, next: () => void) => next() }));
vi.mock("../../src/lib/deviceBinding", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceBinding")>()), getBoundDevice: async () => h.device }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: { eventType: string }) => { h.events.push(e); } }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: { action: string }) => { h.audits.push(a); }, recordConsents: async () => undefined }));
vi.mock("../../src/lib/notificationProviders", () => ({ notificationProviders: { sendSMS: async (p: { phoneNumber: string; message: string }) => { h.sms.push(p); return { success: true }; } } }));

import phoneChange from "../../src/routes/phoneChange";
import { recordOtpProof, createAccountPin, markPinVerified } from "../../src/lib/pinService";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { handleSendSmsHook } from "../../src/lib/supabaseSmsHook";
import crypto from "node:crypto";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth/phone-change", phoneChange); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));

const OLD = "+2348031230001", NEW = "+2348031230002", S1 = "sess-1";
async function ready({ pin = true, otp = true }: { pin?: boolean; otp?: boolean } = {}) {
  await createAccountPin("u1", "1234");
  if (otp) await recordOtpProof(S1, "u1");
  if (pin) await markPinVerified(S1, "u1", 1);
}
beforeEach(() => {
  mem.db.reset(); __resetAttemptGuardMemory(); h.events = []; h.audits = []; h.sms = []; h.authUpdates = []; h.device = { device_id: "dev-1" }; h.rpcFails = false;
  process.env.OTP_MOCK_MODE = "true"; delete process.env.PHONE_CHANGE_NATIVE_VERIFIED; vi.unstubAllGlobals();
  mem.db.rows("users").push({ id: "u1", phone_number: OLD }, { id: "u2", phone_number: "+2348031230099" });
  mem.db.rows("profiles").push({ user_id: "u1", pin_set: true, phone_number: OLD });
  mem.db.rows("devices").push({ user_id: "u1", device_id: "dev-1", is_bound: true, activation_kind: "first" });
});
const post = async (path: string, body: unknown, sid = S1) => {
  const r = await fetch(base + "/auth/phone-change" + path, { method: "POST", headers: { "content-type": "application/json", "x-user": "u1", authorization: `Bearer ${fakeToken(sid)}` }, body: JSON.stringify(body) });
  return { status: r.status, retry: r.headers.get("retry-after"), body: await r.json().catch(() => ({})) as Record<string, unknown> };
};
const request = (newPhone = NEW) => post("/request", { newPhone });
// Replace the global fetch only for calls to Supabase; the test's own calls to the local server pass through.
const realFetch = globalThis.fetch;
const stubSupabaseFetch = (h: (url: string, init: { method: string; body?: string }) => { ok: boolean; status: number; text: () => Promise<string> }) =>
  vi.stubGlobal("fetch", async (url: string, init: { method: string; body?: string }) => (String(url).startsWith("https://example.invalid") ? h(url, init) : realFetch(url as never, init as never)));
const verify = (requestId: unknown, otp: unknown = "000000") => post("/verify", { requestId, otp });

describe("every step is guarded", () => {
  it("without the PIN verified for this session nothing starts (no request, no code, no row)", async () => {
    await ready({ pin: false });
    const r = await request(); expect([r.status, r.body.code]).toEqual([403, "PIN_VERIFICATION_REQUIRED"]);
    expect(mem.db.rows("phone_change_requests")).toHaveLength(0); expect(h.sms).toHaveLength(0);
  });
  it("an account with no server PIN cannot change its number", async () => { await recordOtpProof(S1, "u1"); expect((await request()).body.code).toBe("PIN_ENROLMENT_REQUIRED"); });
  it("without a fresh code to the CURRENT number (last 10 minutes) it is refused; there is no bypass for an unavailable old number", async () => {
    await ready({ otp: false }); await markPinVerified(S1, "u1", 1);
    expect((await request()).body.code).toBe("FRESH_OTP_REQUIRED");
    await recordOtpProof(S1, "u1"); await markPinVerified(S1, "u1", 1);
    mem.db.rows("auth_session_proofs")[0].otp_verified_at = new Date(Date.now() - 11 * 60_000).toISOString();
    expect((await request()).body.code).toBe("FRESH_OTP_REQUIRED");
  });
  it("without a bound device it is refused", async () => { await ready(); h.device = null; expect((await request()).status).toBe(403); });
  it("not a Nigerian mobile, or the same number, is refused with a plain message", async () => {
    await ready();
    expect((await request("+14155550123")).body.code).toBe("PHONE_INVALID");
    expect((await request(OLD)).body.code).toBe("PHONE_UNCHANGED");
  });
});

describe("the happy path completes atomically and is fully recorded", () => {
  it("request -> code to the NEW number -> number changed in our tables and the sign-in record, old number alerted, event + audit written, outflow restriction re-armed", async () => {
    await ready();
    const rq = await request(); expect(rq.status).toBe(200);
    expect(mem.db.rows("phone_change_requests")[0]).toMatchObject({ old_phone: OLD, new_phone: NEW, via: "mock", status: "pending" });
    expect(h.sms.map(s => s.phoneNumber)).toEqual([OLD]);                                        // alert to the OLD number; the code for the new number goes through the SMS hook, never here
    expect(h.sms[0].message).toMatch(/request was made to change/);
    const done = await verify(rq.body.requestId); expect(done.status).toBe(200); expect(done.body.phone).toBe(NEW);
    expect(mem.db.rows("users")[0].phone_number).toBe(NEW); expect(mem.db.rows("profiles")[0].phone_number).toBe(NEW);
    expect(h.authUpdates).toEqual([{ id: "u1", attrs: { phone: "2348031230002", phone_confirm: true, email: "2348031230002@chiuba.local", email_confirm: true } }]);   // bare digits, phone and synthetic email together, and NO password (a password change would end sessions)
    expect(h.events.map(e => e.eventType)).toEqual(["phone_changed"]);
    expect(h.sms.map(s => s.phoneNumber)).toEqual([OLD, OLD]); expect(h.sms[1].message).toMatch(/was just changed/);
    expect(h.audits.map(a => a.action)).toContain("phone_change_requested"); expect(mem.db.rows("audit_logs").map(a => a.action)).toContain("phone_changed");
    expect(mem.db.rows("devices")[0].activation_kind).toBe("replacement");                       // existing 24-hour external-outflow restriction applies again
  });
  it("repeating the final step after success is harmless (no second event, no second alert)", async () => {
    await ready(); const rq = await request(); await verify(rq.body.requestId);
    const again = await verify(rq.body.requestId); expect([again.status, again.body.phone]).toEqual([200, NEW]);
    expect(h.events).toHaveLength(1); expect(h.sms).toHaveLength(2);
  });
  it("if the database step fails, nothing changes and the customer can retry the same code", async () => {
    await ready(); const rq = await request(); h.rpcFails = true;
    expect((await verify(rq.body.requestId)).status).toBe(500);
    expect(mem.db.rows("users")[0].phone_number).toBe(OLD); expect(h.events).toHaveLength(0);
    h.rpcFails = false; expect((await verify(rq.body.requestId)).status).toBe(200); expect(mem.db.rows("users")[0].phone_number).toBe(NEW);
  });
});

describe("neutral answer for a number that is already registered", () => {
  it("looks identical to a free number, sends nothing and cannot be completed", async () => {
    await ready();
    const taken = await request("+2348031230099");
    expect(taken.status).toBe(200); expect(Object.keys(taken.body).sort()).toEqual(["expiresAt", "mockOtp", "requestId", "success"]);
    const free = await request(); expect(Object.keys(free.body).sort()).toEqual(Object.keys(taken.body).sort());
    expect(mem.db.rows("phone_change_requests").map(r => r.new_phone)).toEqual([NEW]);          // no row, no code, no alert for the taken number
    expect(h.sms.map(s => s.phoneNumber)).toEqual([OLD]);                                        // only the free request alerted
    const stuck = await verify(taken.body.requestId); expect([stuck.status, stuck.body.code]).toEqual([400, "PHONE_CODE_INVALID"]);
    expect(mem.db.rows("users").find(u => u.id === "u1")!.phone_number).toBe(OLD);
  });
  it("a number someone else is already mid-way to changing to gets the same neutral answer", async () => {
    await ready(); mem.db.rows("phone_change_requests").push({ id: crypto.randomUUID(), user_id: "u2", old_phone: "+2348031230099", new_phone: NEW, status: "pending", attempts: 0 });
    const r = await request(); expect(r.status).toBe(200); expect(mem.db.rows("phone_change_requests").filter(x => x.user_id === "u1")).toHaveLength(0);
  });
});

describe("codes: attempts, expiry, wrong request", () => {
  it("five wrong codes cancel the request; the right code afterwards no longer works", async () => {
    await ready(); const rq = await request();
    for (let i = 0; i < 5; i++) expect((await verify(rq.body.requestId, "111111")).body.code).toBe("PHONE_CODE_INVALID");
    expect((await verify(rq.body.requestId)).status).toBe(400); expect(mem.db.rows("users")[0].phone_number).toBe(OLD);
  });
  it("an expired request cannot be completed", async () => {
    await ready(); const rq = await request(); mem.db.rows("phone_change_requests")[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect((await verify(rq.body.requestId)).status).toBe(400); expect(mem.db.rows("phone_change_requests")[0].status).toBe("expired");
  });
  it("a malformed or foreign request id / code is rejected the same way", async () => {
    await ready(); await request();
    for (const [id, otp] of [["nope", "000000"], [crypto.randomUUID(), "000000"], [mem.db.rows("phone_change_requests")[0].id, "12"], [mem.db.rows("phone_change_requests")[0].id, 123456]]) expect((await verify(id, otp)).body.code).toBe("PHONE_CODE_INVALID");
  });
  it("a new request replaces an unfinished earlier one", async () => {
    await ready(); const a = await request(); const b = await request("+2348031230003");
    expect(mem.db.rows("phone_change_requests").find(r => r.id === a.body.requestId)!.status).toBe("cancelled");
    expect((await verify(a.body.requestId)).status).toBe(400); expect((await verify(b.body.requestId)).status).toBe(200);
  });
});

describe("cooldown and request limits", () => {
  it("after a successful change another change is refused for 24 hours (with a retry time)", async () => {
    await ready(); const rq = await request(); await verify(rq.body.requestId);
    const again = await request("+2348031230003"); expect([again.status, again.body.code]).toEqual([429, "PHONE_CHANGE_COOLDOWN"]); expect(Number(again.retry)).toBeGreaterThan(80_000);
    mem.db.rows("phone_change_requests")[0].completed_at = new Date(Date.now() - 25 * 3600_000).toISOString();
    mem.db.rows("users")[0].phone_number = NEW;
    expect((await request("+2348031230003")).status).toBe(200);
  });
  it("at most 3 requests an hour per customer and per target number", async () => {
    await ready();
    for (let i = 0; i < 3; i++) expect((await request(`+23480312300${10 + i}`)).status).toBe(200);
    const fourth = await request("+2348031230013"); expect([fourth.status, fourth.body.code]).toEqual([429, "PHONE_CHANGE_LIMIT"]);
  });
});

describe("real (non-mock) path is refused until the Supabase delivery has been verified", () => {
  it("with mock OTP off and the verification switch unset, nothing is sent and the answer is 'unavailable'", async () => {
    await ready(); process.env.OTP_MOCK_MODE = "false";
    const fetchSpy = vi.fn(() => ({ ok: true, status: 200, text: async () => "" })); stubSupabaseFetch(fetchSpy);
    const r = await request(); expect([r.status, r.body.code]).toEqual([503, "PHONE_CHANGE_UNAVAILABLE"]); expect(fetchSpy).not.toHaveBeenCalled();
    expect(mem.db.rows("phone_change_requests")).toHaveLength(0);
  });
  it("with the switch on, it asks Supabase (PUT /auth/v1/user) to send the code to the NEW number and checks it through /auth/v1/verify (phone_change); the mock code is not accepted", async () => {
    await ready(); process.env.OTP_MOCK_MODE = "false"; process.env.PHONE_CHANGE_NATIVE_VERIFIED = "true";
    const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
    stubSupabaseFetch((url, init) => { calls.push({ url, method: init.method, body: JSON.parse(init.body ?? "{}") }); return { ok: true, status: 200, text: async () => "" }; });
    const rq = await request(); expect(rq.status).toBe(200); expect(rq.body.mockOtp).toBeUndefined();
    expect(calls[0]).toMatchObject({ url: "https://example.invalid/auth/v1/user", method: "PUT", body: { phone: "2348031230002" } });
    expect(mem.db.rows("phone_change_requests")[0].via).toBe("supabase");
    const ok = await verify(rq.body.requestId, "123456"); expect(ok.status).toBe(200);
    expect(calls[1]).toMatchObject({ url: "https://example.invalid/auth/v1/verify", method: "POST", body: { type: "phone_change", phone: "2348031230002", token: "123456" } });
    expect(h.authUpdates).toEqual([]);                                                          // Supabase itself confirmed the number: we do not touch it in the real path
  });
  it("if Supabase refuses to send, the request is cancelled and the customer is told to retry", async () => {
    await ready(); process.env.OTP_MOCK_MODE = "false"; process.env.PHONE_CHANGE_NATIVE_VERIFIED = "true";
    stubSupabaseFetch(() => ({ ok: false, status: 500, text: async () => "" }));
    const r = await request(); expect([r.status, r.body.code]).toEqual([502, "PHONE_CODE_NOT_SENT"]); expect(mem.db.rows("phone_change_requests")[0].status).toBe("cancelled");
  });
});

describe("the SMS hook sends a number-change code to the NEW number", () => {
  const secret = "v1,whsec_" + Buffer.from("k".repeat(32)).toString("base64"); let hookCalls = 0;
  const send = async (user: Record<string, string>) => {
    const raw = Buffer.from(JSON.stringify({ user, sms: { otp: "654321" } })); const id = `msg_${++hookCalls}`, ts = String(Math.floor(Date.now() / 1000));   // a real webhook-id is unique per delivery; the hook now ignores a repeated id
    const sig = crypto.createHmac("sha256", Buffer.from(secret.replace(/^v1,whsec_/, ""), "base64")).update(`${id}.${ts}.${raw.toString()}`).digest("base64");
    const sent: string[] = [];
    const res = await handleSendSmsHook(raw, { "webhook-id": id, "webhook-timestamp": ts, "webhook-signature": `v1,${sig}` }, { env: { SUPABASE_SEND_SMS_HOOK_SECRET: secret, SMS_OTP_EXPIRY_MINUTES: "10" } as never, send: async p => { sent.push(p.phoneNumber); return { success: true } as never; } });
    return { res, sent };
  };
  it("prefers user.new_phone when present", async () => { const { res, sent } = await send({ phone: "2348031230001", new_phone: "2348031230002" }); expect(res.status).toBe(200); expect(sent).toEqual(["+2348031230002"]); });
  it("a normal sign-in code still goes to user.phone", async () => { const { sent } = await send({ phone: "2348031230001" }); expect(sent).toEqual(["+2348031230001"]); });
});

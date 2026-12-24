import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import crypto from "node:crypto";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// ROUTE-LEVEL regression tests for the onboarding front door (Onboarding Stage F1, F2, F3). The REAL auth router runs over HTTP, with the REAL client device-proof signer
// (src/lib/deviceProof.ts, the code the phone runs) and the REAL proof verifier. Only the database is a recording stub, so these run without any hosted project.
// What this proves: the phone the app sends, in any accepted spelling, reaches the same canonical identity; the device proof the app signs verifies against what the
// route reconstructs; a wrong or altered proof is refused; a brand-new customer is not asked for a proof; the unsafe /auth/register route is gone.
// What it does NOT prove: Supabase's own OTP behaviour, SMS delivery, or anything on a physical phone (see docs/launch/ONBOARDING_STAGE_LEDGER.md).
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";

const db = vi.hoisted(() => ({ createError: false, usersRowExists: true, loginMatches: [] as { email: string }[], loginInArgs: [] as unknown[][], createdUserPhone: [] as string[] }));

vi.mock("../../src/lib/supabase", () => {
  const builder = (table: string) => {
    const state: { table: string; inArgs?: unknown[] } = { table };
    const result = () => {
      if (state.table === "users" && state.inArgs) return { data: db.loginMatches, error: null };
      if (state.table === "users") return { data: db.usersRowExists ? { id: "u1" } : null, error: null };
      return { data: null, error: null };
    };
    const b: Record<string, unknown> = {};
    for (const m of ["select", "insert", "update", "upsert", "delete", "eq", "neq", "gt", "gte", "lt", "lte", "is", "or", "order", "limit", "range", "match", "not", "contains", "ilike"]) b[m] = () => b;
    b.in = (_col: string, vals: unknown[]) => { state.inArgs = vals; db.loginInArgs.push(vals); return b; };
    b.maybeSingle = async () => { const r = result(); return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: null }; };
    b.single = b.maybeSingle;
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return b;
  };
  const session = { access_token: "tok", refresh_token: "ref", expires_at: Math.floor(Date.now() / 1000) + 3600 };
  const client = { auth: { signInWithPassword: async () => ({ data: { session, user: { id: "u1" } }, error: null }), signInWithOtp: async () => ({ error: null }), verifyOtp: async () => ({ data: { user: null }, error: { message: "bad" } }) } };
  const supabase = {
    from: (t: string) => builder(t), rpc: async () => ({ data: null, error: null }),
    auth: { admin: { createUser: async (a: { phone?: string }) => { if (db.createError) return { data: { user: null }, error: { message: 'duplicate key value violates unique constraint "users_phone_key"', code: "unexpected_failure" } }; if (a.phone) db.createdUserPhone.push(a.phone); return { data: { user: { id: "u1" } }, error: null }; }, updateUserById: async () => ({ error: null }), signOut: async () => ({}), getUserById: async () => ({ data: { user: null }, error: null }), listUsers: async () => ({ data: { users: [] }, error: null }) } },
  };
  return { supabase, createAuthClient: () => client };
});
// The proof verifier is real; only its database writes (replay nonce, device row) are stubbed.
vi.mock("../../src/lib/deviceBinding", async (orig) => {
  const real = await orig<typeof import("../../src/lib/deviceBinding")>();
  return {
    ...real,
    consumeChallengeNonce: async () => "fresh",
    activateDevice: async () => ({ ok: true }),
    bindDeviceOnSessionIssue: async (p: Parameters<typeof real.bindDeviceOnSessionIssue>[0]) => {
      if (p.skipIfNoUserRow && !db.usersRowExists) return { ok: true as const };
      const proof = real.parseDeviceProof(p.rawProof);
      if (proof === null) return { ok: false as const, status: 400, code: "DEVICE_CREDENTIAL_REQUIRED", error: "x" };
      if (proof === "invalid") return { ok: false as const, status: 400, code: "INVALID_DEVICE_PROOF", error: "x" };
      const v = real.verifyDeviceProof(proof, p.context);
      return v.ok ? { ok: true as const } : { ok: false as const, status: 400, code: "INVALID_DEVICE_PROOF", error: "x" };
    },
  };
});

import authRouter from "../../src/routes/auth";
import { issueDeviceChallenge } from "../../src/lib/deviceBinding";
import { signDeviceProof } from "../../../src/lib/deviceProof";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth", authRouter); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { db.usersRowExists = true; db.loginMatches = []; db.loginInArgs = []; db.createdUserPhone = []; });

const key = crypto.randomBytes(32).toString("hex");
const post = async (path: string, body: unknown) => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> }; };
const proofFor = (context: string, k = key) => signDeviceProof(k, issueDeviceChallenge().challenge, context, { deviceType: "ios", osVersion: "17.0" });
// each test uses its own number: the per-phone OTP limiters are real and in memory
let counter = 0; const num = () => { counter++; const tail = String(10000000 + counter).slice(-8); return { local: `0803${tail.slice(0, 7)}`, e164: `+234803${tail.slice(0, 7)}`.replace(/^\+2340/, "+234"), bare: "" }; };
const forms = (tail7: string) => ({ local: `0803${tail7}`, plus: `+234803${tail7}`, bare: `234803${tail7}` });
const tail = () => { counter++; return String(1000000 + counter); };

describe("F2: any accepted spelling reaches the same canonical identity", () => {
  it("request-otp accepts 0803..., +234803... and 234803..., and rejects what is not a Nigerian mobile", async () => {
    const f = forms(tail());
    for (const phone of [f.local, f.plus, f.bare]) { counter++; const t = forms(String(2000000 + counter)); const v = phone === f.local ? t.local : phone === f.plus ? t.plus : t.bare; expect((await post("/auth/request-otp", { phone: v })).status, v).toBe(200); }
    for (const bad of ["", "08012", "+14155550123", "0601234567", "+234234803123456", "0803x1234567", "abc", null]) expect((await post("/auth/request-otp", { phone: bad })).status, String(bad)).toBe(400);
  });
  it("the three spellings of one number are one identity for the OTP limiter (3 requests per 10 minutes in total, not per spelling)", async () => {
    const f = forms(tail());
    const statuses = [];
    for (const p of [f.local, f.plus, f.bare, f.local]) statuses.push((await post("/auth/request-otp", { phone: p })).status);
    expect(statuses).toEqual([200, 200, 200, 429]);
  });
  it("a new customer verified with any spelling is created under the same Supabase identity (digits only, no plus)", async () => {
    db.usersRowExists = false; const f = forms(tail());
    for (const p of [f.local, f.plus, f.bare]) { const r = await post("/auth/verify-otp", { phone: p, otp: "000000" }); expect(r.status, p).toBe(200); }
    expect(new Set(db.createdUserPhone)).toEqual(new Set([f.bare]));
  });
  it("POST /auth/register is retired: it answers like an unknown path and creates nothing", async () => {
    const r = await post("/auth/register", { phone: "08031234567", password: "x" });
    expect(r.status).toBe(404); expect(db.createdUserPhone).toEqual([]);
  });
});

describe("F1: the device proof the app signs verifies against what the route reconstructs", () => {
  it("existing customer, proof signed over otp:<+234 number> exactly as the app does, any body spelling: accepted", async () => {
    const f = forms(tail());
    for (const bodyPhone of [f.plus, f.local, f.bare]) { counter++; const g = forms(String(3000000 + counter)); const bp = bodyPhone === f.plus ? g.plus : bodyPhone === f.local ? g.local : g.bare;
      const r = await post("/auth/verify-otp", { phone: bp, otp: "000000", device: proofFor(`otp:${g.plus}`) }); expect(r.status, bp).toBe(200); }
  });
  it("a proof signed over a DIFFERENT number is refused (altered phone number)", async () => {
    const a = forms(tail()); const b = forms(tail());
    const r = await post("/auth/verify-otp", { phone: a.plus, otp: "000000", device: proofFor(`otp:${b.plus}`) });
    expect(r.status).toBe(400); expect(r.body.code).toBe("INVALID_DEVICE_PROOF");
  });
  it("the contract is the canonical form: a proof signed over the local spelling is refused", async () => {
    const a = forms(tail());
    expect((await post("/auth/verify-otp", { phone: a.plus, otp: "000000", device: proofFor(`otp:${a.local}`) })).status).toBe(400);
  });
  it("a proof for another purpose (login:, bind:) cannot be replayed here", async () => {
    const a = forms(tail());
    for (const ctx of [`login:${a.plus}`, `bind:u1`]) expect((await post("/auth/verify-otp", { phone: a.plus, otp: "000000", device: proofFor(ctx) })).status, ctx).toBe(400);
  });
  it("no proof, a malformed proof and a tampered signature are refused for an existing customer", async () => {
    const a = forms(tail()); const good = proofFor(`otp:${a.plus}`);
    const none = await post("/auth/verify-otp", { phone: a.plus, otp: "000000" }); expect([none.status, none.body.code]).toEqual([400, "DEVICE_CREDENTIAL_REQUIRED"]);
    expect((await post("/auth/verify-otp", { phone: a.plus, otp: "000000", device: { nope: true } })).status).toBe(400);
    const sig = (good as { signature: string }).signature; const flipped = { ...good, signature: (sig[0] === "a" ? "b" : "a") + sig.slice(1) };
    expect((await post("/auth/verify-otp", { phone: a.plus, otp: "000000", device: flipped })).status).toBe(400);
  });
  it("a proof from a different key than the one in the request body fails (invalid device)", async () => {
    const a = forms(tail()); const other = crypto.randomBytes(32).toString("hex"); const p = proofFor(`otp:${a.plus}`, other);
    const forged = { ...p, publicKey: (proofFor(`otp:${a.plus}`) as { publicKey: string }).publicKey };
    expect((await post("/auth/verify-otp", { phone: a.plus, otp: "000000", device: forged })).status).toBe(400);
  });
  it("a brand-new customer (no users row yet) is not asked for a proof", async () => {
    db.usersRowExists = false; const a = forms(tail());
    expect((await post("/auth/verify-otp", { phone: a.plus, otp: "000000" })).status).toBe(200);
  });
});

describe("journey: incorrect code", () => {
  it("a wrong code is refused with the generic message and issues no session", async () => {
    const a = forms(tail()); const r = await post("/auth/verify-otp", { phone: a.plus, otp: "123456" });
    expect(r.status).toBe(400); expect(r.body.error).toBe("Invalid or expired code"); expect(r.body.token).toBeUndefined();
  });
  it("a malformed code is refused before any check", async () => {
    const a = forms(tail()); for (const otp of ["12345", "abcdef", "1234567", ""]) expect((await post("/auth/verify-otp", { phone: a.plus, otp })).status, otp).toBe(400);
  });
});

describe("F3: login resolves every spelling to one customer, and never guesses", () => {
  it("looks the number up under its canonical, bare and local shapes", async () => {
    db.loginMatches = [{ email: "a@chiuba.local" }]; const a = forms(tail());
    for (const p of [a.local, a.plus, a.bare]) await post("/auth/login", { phone: p, password: "pw" });
    expect(db.loginInArgs.length).toBe(3);
    for (const args of db.loginInArgs) expect(new Set(args)).toEqual(new Set([a.plus, a.bare, a.local]));
  });
  it("two records for one number is refused, never resolved by guessing", async () => {
    db.loginMatches = [{ email: "a@x" }, { email: "b@x" }]; const a = forms(tail());
    expect((await post("/auth/login", { phone: a.plus, password: "pw" })).status).toBe(401);
  });
  it("a number that is not a Nigerian mobile cannot match anyone", async () => {
    expect((await post("/auth/login", { phone: "+14155550123", password: "pw" })).status).toBe(401); expect(db.loginInArgs.length).toBe(0);
  });
});

// ── The actual customer journey, app side to backend, for every way a customer can type their number ───────────────────────────────────────────────────────────────────────
// The app functions are the REAL ones (src/lib/phoneCanonical.ts, the real device-proof signer); the steps are exactly what GetStartedScreen -> VerifyNumberScreen do:
//   typed text -> toCanonicalPhone -> POST /auth/request-otp {canonical} -> navigate with the canonical number -> canonicalPhone(param) -> device proof over otp:<canonical>
//   -> POST /auth/verify-otp {canonical, 000000 (development mock), device}.
import { toCanonicalPhone, canonicalPhone } from "../../../src/lib/phoneCanonical";
describe("app-to-backend OTP journey for each supported way of typing the same kind of number", () => {
  const typings: [string, (n10: string) => string][] = [
    ["08031234567 (local, with 0)", n => `0${n}`], ["8031234567 (national, no 0)", n => n], ["2348031234567 (country code, no plus)", n => `234${n}`], ["+2348031234567 (full international)", n => `+234${n}`],
    ["0803 123 4567 (spaced)", n => `0${n}`.replace(/^(\d{4})(\d{3})(\d+)$/, "$1 $2 $3")], ["+234 803 123 4567 (spaced international)", n => `+234 ${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`],
  ];
  for (const [label, type] of typings) {
    it(`new customer, typed as ${label}: same canonical number in every request, one Supabase identity, no proof asked`, async () => {
      db.usersRowExists = false; const n10 = `803${tail()}`; const canonical = `+234${n10}`;
      const resolved = toCanonicalPhone(type(n10)); expect(resolved).toBe(canonical);
      expect((await post("/auth/request-otp", { phone: resolved })).status).toBe(200);
      const onVerifyScreen = canonicalPhone(resolved!);                                    // what VerifyNumberScreen derives from its route param
      expect(onVerifyScreen).toBe(canonical);
      const r = await post("/auth/verify-otp", { phone: onVerifyScreen, otp: "000000" });
      expect(r.status).toBe(200); expect(db.createdUserPhone).toEqual([canonical.slice(1)]);
    });
    it(`existing customer, typed as ${label}: the device proof the app signs over the canonical number verifies`, async () => {
      db.usersRowExists = true; const n10 = `803${tail()}`; const canonical = `+234${n10}`;
      const resolved = toCanonicalPhone(type(n10))!; expect(resolved).toBe(canonical);
      expect((await post("/auth/request-otp", { phone: resolved })).status).toBe(200);
      const onVerifyScreen = canonicalPhone(resolved);
      const r = await post("/auth/verify-otp", { phone: onVerifyScreen, otp: "000000", device: proofFor(`otp:${onVerifyScreen}`) });
      expect(r.status).toBe(200);
    });
  }
  it("a number the app refuses never reaches the backend as a different number: the same inputs are also refused by the backend", async () => {
    for (const bad of ["+234234803123456", "080312345", "+14155550123", "0803x1234567"]) { expect(toCanonicalPhone(bad), bad).toBeNull(); expect((await post("/auth/request-otp", { phone: bad })).status, bad).toBe(400); }
  });
  it("the backend names the reason in plain language", async () => {
    const r = await post("/auth/request-otp", { phone: "+234234803123456" }); expect(r.body.code).toBe("PHONE_INVALID"); expect(String(r.body.error)).toMatch(/10 digits/);
  });
  it("numbers the numbering data does not recognise are refused with a clear message, not a generic failure", async () => {
    const r = await post("/auth/request-otp", { phone: "09171234567" }); expect(r.status).toBe(400); expect(r.body.reason).toBe("not_assigned_range");
  });
});

describe("Stage 3 error masking: a database error never reaches the customer (verify-otp)", () => {
  it("when the phone user cannot be created, the customer gets a plain message with no constraint or column names; the operator log keeps the code only", async () => {
    db.createError = true; db.usersRowExists = false; db.loginMatches = [];
    const logged: unknown[][] = []; const spy = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => { logged.push(a); });
    try {
      const r = await post("/auth/verify-otp", { phone: "08031234599", otp: "000000" });
      expect(r.status).toBe(500);
      expect(JSON.stringify(r.body)).not.toMatch(/duplicate|constraint|users_phone_key|unique/i);
      expect(String((r.body as { error?: string }).error)).toContain("We couldn't verify your phone number right now");
      expect(logged.flat().join(" ")).toContain("[AUTH] could not create the phone user:");
      expect(logged.flat().join(" ")).not.toMatch(/constraint|users_phone_key/);
    } finally { spy.mockRestore(); db.createError = false; db.usersRowExists = true; }
  });
});

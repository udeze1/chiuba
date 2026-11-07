import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// Onboarding Stage F5, route level. The real auth router, a recording auth/database stub. Proves: per-account lockout on /login that survives rotating sources, only
// failures count, a success clears the count, a right-password-wrong-device refusal counts (it is a PIN oracle), unknown and real accounts answer identically,
// /set-pin cannot overwrite an existing PIN, /change-pin needs the current PIN and shares the lockout, and no password reaches the logs.
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";

const st = vi.hoisted(() => ({
  passwords: new Map<string, string>(), dbUpdates: [] as { table: string; v: unknown }[], authPhoneUpdates: [] as string[], pinSet: true, deviceRefusal: false, updates: [] as string[],
  users: new Map<string, { id: string; email: string }>(),
}));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _res: unknown, next: () => void) => { req.userId = req.headers["x-user"] ?? "u1"; next(); } }));
vi.mock("../../src/lib/supabase", () => {
  const builder = (table: string) => {
    let filter: { col?: string; val?: unknown } = {};
    const b: Record<string, unknown> = {};
    b.update = (v: unknown) => { st.dbUpdates.push({ table, v }); return b; };
    for (const m of ["select", "insert", "upsert", "delete", "neq", "gt", "gte", "lt", "lte", "is", "or", "order", "limit", "range", "ilike", "match", "not", "contains"]) b[m] = () => b;
    b.eq = (c: string, v: unknown) => { filter = { col: c, val: v }; return b; };
    b.in = (_c: string, vals: unknown[]) => { filter = { col: "phone_number", val: vals }; return b; };
    const result = () => {
      if (table === "profiles") return { data: { pin_set: st.pinSet }, error: null };
      if (table === "users" && filter.col === "phone_number") { const rows = [...st.users.values()].filter(u => (filter.val as string[]).some(v => v === "+2348031230001")); return { data: rows.map(r => ({ email: r.email })), error: null }; }
      if (table === "users") return { data: { id: "u1" }, error: null };
      return { data: null, error: null };
    };
    b.maybeSingle = async () => { const r = result(); return { data: Array.isArray(r.data) ? (r.data[0] ?? null) : r.data, error: null }; };
    b.single = b.maybeSingle;
    b.then = (res: (v: unknown) => unknown) => Promise.resolve(result()).then(res);
    return b;
  };
  const session = { access_token: "tok", refresh_token: "ref", expires_at: Math.floor(Date.now() / 1000) + 3600 };
  const client = { auth: { signInWithPassword: async ({ email, password }: { email: string; password: string }) => st.passwords.get(email) === password ? { data: { session, user: { id: "u1" } }, error: null } : { data: { session: null, user: null }, error: { message: "Invalid login credentials" } } } };
  const supabase = {
    from: (t: string) => builder(t), rpc: async () => ({ data: null, error: null }),
    auth: { admin: {
      getUserById: async (id: string) => ({ data: { user: { id, email: "a@chiuba.local" } }, error: null }),
      updateUserById: async (_id: string, a: { password?: string; phone?: string }) => { if (a.phone) st.authPhoneUpdates.push(a.phone); if (a.password) { st.passwords.set("a@chiuba.local", a.password); st.updates.push(a.password); } return { error: null }; },
      signOut: async () => ({}), createUser: async () => ({ data: { user: { id: "u1" } }, error: null }), listUsers: async () => ({ data: { users: [] }, error: null }) } },
  };
  return { supabase, createAuthClient: () => client };
});
vi.mock("../../src/lib/deviceBinding", async (orig) => {
  const real = await orig<typeof import("../../src/lib/deviceBinding")>();
  return { ...real, getBoundDevice: async () => (st.deviceRefusal ? { id: "dev" } : null),
    bindDeviceOnSessionIssue: async () => (st.deviceRefusal ? { ok: false as const, status: 400, code: "INVALID_DEVICE_PROOF", error: "device" } : { ok: true as const }) };
});

import authRouter from "../../src/routes/auth";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth", authRouter); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
beforeEach(() => { __resetAttemptGuardMemory(); st.passwords.clear(); st.passwords.set("a@chiuba.local", "chiuba-2348031230001-1234"); st.pinSet = true; st.deviceRefusal = false; st.updates = []; st.dbUpdates = []; st.authPhoneUpdates = []; st.users.clear(); st.users.set("u1", { id: "u1", email: "a@chiuba.local" }); });
const post = async (path: string, body: unknown, ip = "1.1.1.1") => { const r = await fetch(base + path, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) }); return { status: r.status, retry: r.headers.get("retry-after"), body: await r.json().catch(() => ({})) as Record<string, unknown> }; };
const login = (pw: string, phone = "+2348031230001") => post("/auth/login", { phone, password: pw });
const RIGHT = "chiuba-2348031230001-1234";

describe("F5: per-account lockout on /auth/login", () => {
  it("5 wrong PINs lock the account: the 6th try is refused even with the CORRECT PIN, with a retry time", async () => {
    for (let i = 0; i < 5; i++) expect((await login(`chiuba-2348031230001-000${i}`)).status).toBe(401);
    const locked = await login(RIGHT); expect(locked.status).toBe(429); expect(Number(locked.retry)).toBeGreaterThan(0); expect(String(locked.body.error)).toMatch(/try again in about/);
  });
  it("rotating the source address does not help (the count is per account)", async () => {
    for (let i = 0; i < 5; i++) await post("/auth/login", { phone: "+2348031230001", password: "wrong" + i }, `9.9.9.${i + 1}`);
    expect((await post("/auth/login", { phone: "+2348031230001", password: RIGHT }, "8.8.8.8")).status).toBe(429);
  });
  it("only failures count and a success clears them: 4 wrong, 1 right, 4 wrong is still not locked", async () => {
    for (let i = 0; i < 4; i++) await login("bad" + i);
    expect((await login(RIGHT)).status).toBe(200);
    for (let i = 0; i < 4; i++) await login("bad" + i);
    expect((await login(RIGHT)).status).toBe(200);
  });
  it("every spelling of the number is the same account for the lock", async () => {
    for (const p of ["08031230001", "+2348031230001", "2348031230001", "08031230001", "+2348031230001"]) await login("bad", p);
    expect((await login(RIGHT, "2348031230001")).status).toBe(429);
  });
  it("the right password on the wrong device counts as a failure (otherwise it is a free PIN oracle)", async () => {
    st.deviceRefusal = true;
    for (let i = 0; i < 5; i++) expect((await login(RIGHT)).status).toBe(400);
    st.deviceRefusal = false; expect((await login(RIGHT)).status).toBe(429);
  });
  it("an unknown number and a real one answer the same way (no account enumeration through the lock)", async () => {
    const unknown = "+2348031239999";
    for (let i = 0; i < 5; i++) await login("x" + i, unknown);
    const u = await login("x", unknown); for (let i = 0; i < 5; i++) await login("x" + i);
    const k = await login("x"); expect(u.status).toBe(429); expect(k.status).toBe(429); expect(u.body.error).toBe(k.body.error);
  });
  it("the password is never echoed in a response or written to the console", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined); const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const r = await login("chiuba-2348031230001-9999");
    expect(JSON.stringify(r.body)).not.toContain("9999");
    for (const c of [...spy.mock.calls, ...log.mock.calls]) expect(JSON.stringify(c)).not.toContain("9999");
    spy.mockRestore(); log.mockRestore();
  });
});

describe("F5: setting and changing the PIN", () => {
  it("/set-pin cannot overwrite an existing PIN (a stolen session cannot choose a new one)", async () => {
    const r = await post("/auth/set-pin", { password: "chiuba-2348031230001-6666" });
    expect(r.status).toBe(409); expect(r.body.code).toBe("PIN_ALREADY_SET"); expect(st.updates).toEqual([]);
    expect(st.passwords.get("a@chiuba.local")).toBe(RIGHT);
  });
  it("/set-pin repeating the SAME PIN is a harmless retry", async () => {
    const r = await post("/auth/set-pin", { password: RIGHT }); expect(r.status).toBe(200); expect(st.updates).toEqual([]);
  });
  it("/set-pin works for the first PIN", async () => {
    st.pinSet = false; const r = await post("/auth/set-pin", { password: "chiuba-2348031230001-4321" });
    expect(r.status).toBe(200); expect(st.updates).toEqual(["chiuba-2348031230001-4321"]);
  });
  it("/change-pin without the current PIN is refused and changes nothing", async () => {
    expect((await post("/auth/change-pin", { newPassword: "chiuba-2348031230001-7777" })).status).toBe(400); expect(st.updates).toEqual([]);
  });
  it("/change-pin with a wrong current PIN is refused (401) and changes nothing", async () => {
    const r = await post("/auth/change-pin", { newPassword: "chiuba-2348031230001-7777", currentPassword: "chiuba-2348031230001-0000" });
    expect(r.status).toBe(401); expect(r.body.code).toBe("CURRENT_PIN_INCORRECT"); expect(st.updates).toEqual([]);
  });
  it("/change-pin with the right current PIN changes it", async () => {
    const r = await post("/auth/change-pin", { newPassword: "chiuba-2348031230001-7777", currentPassword: RIGHT });
    expect(r.status).toBe(200); expect(st.passwords.get("a@chiuba.local")).toBe("chiuba-2348031230001-7777");
  });
  it("repeated wrong current PINs lock /change-pin (and /set-pin) for that account", async () => {
    for (let i = 0; i < 5; i++) await post("/auth/change-pin", { newPassword: "n", currentPassword: "w" + i });
    expect((await post("/auth/change-pin", { newPassword: "chiuba-2348031230001-7777", currentPassword: RIGHT })).status).toBe(429);
    expect((await post("/auth/set-pin", { password: RIGHT })).status).toBe(429);
  });
});

describe("phone change (journey 12)", () => {
  it("a free number in any spelling is stored canonically in our tables and as bare digits in Supabase", async () => {
    const r = await post("/auth/change-phone", { newPhone: "08031230002", newPassword: "chiuba-2348031230002-1234" });
    expect(r.status).toBe(200); expect(r.body.phone).toBe("+2348031230002");
    expect(st.authPhoneUpdates).toEqual(["2348031230002"]);
    expect(st.dbUpdates.filter(u => u.table === "users" || u.table === "profiles").every(u => (u.v as { phone_number: string }).phone_number === "+2348031230002")).toBe(true);
  });
  it("a number already used by another customer, in ANY stored spelling, is refused (no silent duplicate)", async () => {
    const r = await post("/auth/change-phone", { newPhone: "+2348031230001", newPassword: "x" }); expect(r.status).toBe(409); expect(st.authPhoneUpdates).toEqual([]);
  });
  it("a number that is not a Nigerian mobile is refused", async () => {
    expect((await post("/auth/change-phone", { newPhone: "+14155550123", newPassword: "x" })).status).toBe(400);
  });
});

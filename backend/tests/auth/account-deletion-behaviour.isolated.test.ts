import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";

// FG-33 / account deletion and phone removal (regression and behaviour record, 9 December 2026). NO production behaviour is changed by this file.
// It records, separately: (1) what the route does to the SIGN-IN account (the identity held by Supabase Auth), (2) what the database function does to the customer's records, (3) what is NOT touched
// (the sign-in provider's phone and email; the BVN/NIN claim), and (4) what is unverified. REAL: the auth router. SIMULATED: the database and its function delete_user_account, whose behaviour is copied
// from migration 20260716_account_deletion.sql, and the Supabase Auth admin client (every call is recorded). The four sensitive-action guards and the money-obligation check are tested elsewhere and are
// bypassed here. No hosted Auth, no real phone: what happens to a later sign-up with the same number is NOT shown by this file.
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.NODE_ENV = "test";

const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, authCalls: [] as { fn: string; args: unknown[] }[], rpcCalls: [] as Record<string, any>[], audits: [] as Record<string, any>[], obligations: { blocked: false, reasons: [] as string[] }, banError: null as null | { message: string }, rpcError: null as null | { message: string } }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  const rpc = async (fn: string, a: Record<string, any>) => {
    mem.rpcCalls.push({ fn, ...a });
    if (fn !== "delete_user_account") return { data: null, error: null };
    if (mem.rpcError) return { data: null, error: mem.rpcError };
    // copied from supabase/migrations/20260716_account_deletion.sql
    mem.db.rows("profiles").filter(p => p.user_id === a.p_user_id).forEach(p => Object.assign(p, { full_name: "Deleted User", bvn_hash: null, nin_hash: null, address: null, date_of_birth: null, occupation: null, profile_image_url: null }));
    mem.db.rows("users").filter(u => u.id === a.p_user_id).forEach(u => Object.assign(u, { email: null, phone_number: a.p_tombstone_phone, status: "deleted", deleted_at: "now" }));
    mem.db.rows("accounts").filter(x => x.owner_id === a.p_user_id).forEach(x => Object.assign(x, { account_status: "closed" }));
    return { data: null, error: null };
  };
  const admin = { updateUserById: async (...args: unknown[]) => { mem.authCalls.push({ fn: "updateUserById", args }); return { error: mem.banError }; }, deleteUser: async (...args: unknown[]) => { mem.authCalls.push({ fn: "deleteUser", args }); return { error: null }; }, signOut: async (...args: unknown[]) => { mem.authCalls.push({ fn: "signOut", args }); return { error: null }; } };
  return { supabase: { from: (t: string) => mem.db.from(t), rpc, auth: { admin } }, createAuthClient: () => ({ auth: {} }) };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { userId?: string }, _r: unknown, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/middleware/sensitiveAction", () => ({ sensitiveActionGuards: [], sensitiveActionGuardsWhen: () => (_q: unknown, _r: unknown, n: () => void) => n() }));
vi.mock("../../src/lib/accountDeletionGuard", () => ({ checkFinancialObligations: async () => mem.obligations }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: Record<string, any>) => { mem.audits.push(a); }, recordConsents: async () => undefined }));

import authRouter from "../../src/routes/auth";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth", authRouter); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));
const del = async () => { const r = await fetch(base + "/auth/account", { method: "DELETE" }); return { status: r.status, body: await r.json() as Record<string, any> }; };
const seed = () => {
  mem.db.rows("users").push({ id: "u1", email: "ada@example.test", phone_number: "+2348031234567", status: "active" });
  mem.db.rows("profiles").push({ user_id: "u1", full_name: "Ada Obi", bvn_hash: "h1", nin_hash: "h2", address: "1 Road", date_of_birth: "1990-01-01", occupation: "trader", profile_image_url: "http://x" });
  mem.db.rows("accounts").push({ id: "acc1", owner_id: "u1", owner_type: "user", account_status: "active", balance: 0 });
  mem.db.rows("identity_claims").push({ user_id: "u1", identifier_type: "BVN", identifier_hash: "claim-hash", status: "active" });
};
beforeEach(() => { mem.db.reset(); mem.authCalls = []; mem.rpcCalls = []; mem.audits = []; mem.obligations = { blocked: false, reasons: [] }; mem.banError = null; mem.rpcError = null; seed(); });

describe("1. the sign-in account (Supabase Auth identity)", () => {
  it("is BANNED for about a century; the route changes nothing else about it", async () => {
    const r = await del(); expect([r.status, r.body.success]).toEqual([200, true]);
    const calls = mem.authCalls.filter(c => c.fn === "updateUserById");
    expect(calls).toHaveLength(1);
    expect(calls[0].args[0]).toBe("u1"); expect(calls[0].args[1]).toEqual({ ban_duration: "876000h" });
  });
  it("RECORD: the sign-in identity's phone and email are NOT changed, removed or tombstoned, and the Auth user is NOT deleted (only the ban is sent)", async () => {
    await del();
    expect(mem.authCalls.some(c => c.fn === "deleteUser")).toBe(false);
    for (const c of mem.authCalls.filter(x => x.fn === "updateUserById")) { const attrs = c.args[1] as Record<string, unknown>; expect(Object.keys(attrs)).toEqual(["ban_duration"]); expect(attrs).not.toHaveProperty("phone"); expect(attrs).not.toHaveProperty("email"); }
  });
  it("is banned BEFORE the records are scrubbed; if the ban fails nothing is scrubbed and the customer is told it failed", async () => {
    mem.banError = { message: "auth down" };
    const r = await del(); expect(r.status).toBe(500); expect(mem.rpcCalls).toHaveLength(0);
    expect(mem.db.rows("users")[0].status).toBe("active");
  });
  it("is the existing guard that decides first: unsettled money or obligations refuse the deletion and nothing is banned or scrubbed", async () => {
    mem.obligations = { blocked: true, reasons: ["positive balance"] };
    const r = await del(); expect(r.status).toBe(409); expect(mem.authCalls).toHaveLength(0); expect(mem.rpcCalls).toHaveLength(0);
  });
});

describe("2. the customer's records (database function delete_user_account, simulated from its migration)", () => {
  it("anonymises personal details, tombstones the phone number, clears the email, closes the wallet (the ledger and balance are not touched)", async () => {
    await del();
    expect(mem.rpcCalls[0]).toMatchObject({ fn: "delete_user_account", p_user_id: "u1", p_tombstone_phone: "deleted-u1" });
    const u = mem.db.rows("users")[0]; expect(u).toMatchObject({ phone_number: "deleted-u1", email: null, status: "deleted" });
    expect(mem.db.rows("profiles")[0]).toMatchObject({ full_name: "Deleted User", bvn_hash: null, nin_hash: null, address: null, date_of_birth: null, occupation: null, profile_image_url: null });
    expect(mem.db.rows("accounts")[0]).toMatchObject({ account_status: "closed", balance: 0 });
  });
  it("if the scrub fails AFTER the ban, the customer is still told the account is deleted (access is revoked) and the failure is recorded for investigation", async () => {
    mem.rpcError = { message: "scrub failed" };
    const r = await del(); expect([r.status, r.body.success]).toEqual([200, true]);
    expect(mem.audits.find(a => a.action === "account_deleted")?.metadata.piiScrubFailed).toBe(true);
    expect(mem.db.rows("users")[0].phone_number).toBe("+2348031234567");             // the records were NOT anonymised in this case
  });
});

describe("3. what is NOT touched (recorded, not changed)", () => {
  it("RECORD (simulated): the BVN/NIN claim row stays active after deletion", async () => {
    await del(); expect(mem.db.rows("identity_claims")[0]).toMatchObject({ status: "active", identifier_hash: "claim-hash" });
  });
  it("RECORD (source text of the REAL migration): delete_user_account is defined once, and its body never mentions identity_claims or the Auth users table", () => {
    const dir = path.join(__dirname, "../../../supabase/migrations");
    const defs = fs.readdirSync(dir).filter(f => f.endsWith(".sql")).map(f => ({ f, sql: fs.readFileSync(path.join(dir, f), "utf8") }))
      .filter(x => /CREATE\s+(OR\s+REPLACE\s+)?FUNCTION\s+(public\.)?delete_user_account\s*\(/i.test(x.sql));
    expect(defs.map(d => d.f)).toEqual(["20260716_account_deletion.sql"]);
    const body = defs[0].sql.slice(defs[0].sql.search(/CREATE\s+(OR\s+REPLACE\s+)?FUNCTION\s+(public\.)?delete_user_account/i));
    expect(body).not.toMatch(/identity_claims/i); expect(body).not.toMatch(/auth\.users/i);
  });
  it("source: the route is protected by the four sensitive-action guards (the existing mechanism)", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/routes/auth.ts"), "utf8");
    expect(src).toMatch(/router\.delete\("\/account", authMiddleware, \.\.\.sensitiveActionGuards,/);
  });
});

describe("4. UNVERIFIED by this file (needs the hosted sign-in provider and, for the last, counsel)", () => {
  it.todo("hosted: whether a banned Auth identity still holding the old phone blocks a new sign-up with the same number (the same customer, or the number's next holder)");
  it.todo("hosted: whether the sign-in provider can still send a code to a banned identity");
  it.todo("counsel and retention: whether the BVN/NIN claim should be released, kept or hashed-and-retained after deletion");
});

import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { verifiedUnderPolicy } from "../helpers/recoveryEvidence";
import express from "express";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { MemDb } from "../helpers/memDb";

// LOST-NUMBER RECOVERY, customer side (routes/lostNumber.ts). The real router over HTTP; an in-memory database; recording stand-ins for the database functions (their real behaviour was
// verified in PostgreSQL: local rehearsal database and Chiuba-dev, see the ledger) and for the Supabase Auth admin API (its real effect on phone, email and identities was probed on Chiuba-dev).
// SIMULATED: no SMS, no real Auth service. What it proves: the neutral answers, the order of the completion steps, and what happens when a step fails.
process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";

const h = vi.hoisted(() => ({
  calls: [] as string[], rpcAnswers: {} as Record<string, unknown>, openArgs: [] as Record<string, unknown>[],
  authUsers: new Map<string, { email: string | null }>(), authUpdates: [] as { id: string; attrs: Record<string, unknown> }[], deleted: [] as string[], authFails: false, strayId: null as string | null, finishFails: 0, notes: [] as Record<string, unknown>[], notifyThrows: false,
}));
const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); mem.db = new MemDb();
  return { supabase: {
    from: (t: string) => mem.db.from(t),
    rpc: async (fn: string, args: Record<string, unknown>) => {
      h.calls.push(fn);
      if (fn === "open_lost_number_request") { h.openArgs.push(args); return { data: h.rpcAnswers[fn] ?? { outcome: "opened", case_id: "case-1" }, error: null }; }
      if (fn === "find_auth_user_by_phone") return { data: h.strayId, error: null };
      if (fn === "finish_lost_number_completion" && h.finishFails > 0) { h.finishFails--; return { data: null, error: { message: "db down" } }; }
      return { data: h.rpcAnswers[fn] ?? { outcome: fn === "begin_lost_number_completion" ? "ready" : fn === "finish_lost_number_completion" ? "completed" : "ok" }, error: null };
    },
    auth: { admin: {
      getUserById: async (id: string) => ({ data: { user: { id, email: h.authUsers.get(id)?.email ?? null } }, error: null }),
      updateUserById: async (id: string, attrs: Record<string, unknown>) => { h.calls.push("auth.update"); if (h.authFails) return { error: { message: "auth down" } }; h.authUpdates.push({ id, attrs }); return { error: null }; },
      deleteUser: async (id: string) => { h.calls.push("auth.delete"); h.deleted.push(id); return { error: null }; },
    } },
  } };
});
vi.mock("../../src/lib/recoveryNotifications", () => ({ notifyRecoveryEvent: async (i: Record<string, unknown>) => { h.notes.push(i); if (h.notifyThrows) throw new Error("sms down"); return []; } }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined }));
vi.mock("../../src/middleware/rateLimiter", () => ({ otpRequestLimiter: [], otpVerifyLimiter: [] }));

import lostNumber, { SUBMIT_ANSWER } from "../../src/routes/lostNumber";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { signDeviceProof, publicKeyHexFromPrivate } from "../../../src/lib/deviceProof";
import { issueDeviceChallenge, deviceFingerprintOf } from "../../src/lib/deviceBinding";

let server: Server; let base = "";
beforeAll(async () => { const app = express(); app.use(express.json()); app.use("/auth/lost-number", lostNumber); await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; });
afterAll(() => new Promise<void>(r => server.close(() => r())));

const U = "11111111-aaaa-bbbb-cccc-000000000001", OLD = "+2348031230001", NEW = "+2348031230002", BVN = "12345678901";
// Wave 10: the replacement phone signs a device proof with the app's own code; only the phone that asked can finish.
process.env.SUPABASE_SERVICE_ROLE_KEY ??= "test-only-challenge-secret";
const PHONE = "1".repeat(64), OTHER_PHONE = "2".repeat(64);
const proofFrom = (key: string, replacement = NEW) => signDeviceProof(key, issueDeviceChallenge().challenge, `lostnumber:${replacement}`);
const idOf = (key: string) => { const h = crypto.createHash("sha256").update(`chiuba-lostnumber-device:${deviceFingerprintOf(publicKeyHexFromPrivate(key))}`).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const PHONE_ID = idOf(PHONE);
beforeEach(() => {
  mem.db.reset(); __resetAttemptGuardMemory(); h.calls = []; h.rpcAnswers = {}; h.openArgs = []; h.authUsers = new Map([[U, { email: "2348031230001@chiuba.local" }]]); h.authUpdates = []; h.deleted = []; h.authFails = false; h.strayId = null; h.finishFails = 0; h.notes = []; h.notifyThrows = false;
  process.env.OTP_MOCK_MODE = "true";
  mem.db.rows("users").push({ id: U, phone_number: OLD });
  mem.db.rows("identity_claims").push({ user_id: U, identifier_type: "BVN", identifier_hash: crypto.createHash("sha256").update(BVN).digest("hex"), status: "active" });
});
const post = async (p: string, body: unknown) => { const r = await fetch(base + "/auth/lost-number" + p, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, unknown> }; };
const submit = (o: Record<string, unknown> = {}) => post("/submit", { oldPhone: OLD, replacementPhone: NEW, otp: "000000", identityType: "BVN", identityNumber: BVN, ...o });
const approvedCase = (o: Record<string, unknown> = {}) => mem.db.rows("account_recovery_cases").push({ id: "case-1", user_id: U, kind: "lost_number", status: "approved", replacement_phone: NEW, approval_valid_until: new Date(Date.now() + 3600_000).toISOString(), opened_at: "2026-11-08T10:00:00Z", ...o }) && verifiedUnderPolicy(mem.db.rows("account_recovery_cases").at(-1)!, PHONE_ID);     // as a policy-compliant approval would be (today none can be made)
const complete = (o: Record<string, unknown> = {}) => post("/complete", { oldPhone: OLD, replacementPhone: NEW, otp: "000000", deviceProof: proofFrom(PHONE), ...o });

describe("only available in development mock mode", () => {
  it("every endpoint answers 503 when mock codes are off (real SMS codes are not wired for this journey)", async () => {
    process.env.OTP_MOCK_MODE = "false";
    for (const p of ["/request-code", "/submit", "/status", "/complete"]) expect((await post(p, { phone: NEW })).status).toBe(503);
    expect(h.calls).toEqual([]);
  });
});

describe("submitting a request gives the same answer in every case (no account enumeration)", () => {
  it("matching account, wrong BVN, unknown old number, and an account with no BVN/NIN on file are indistinguishable; only the match reaches the database", async () => {
    const a = await submit();
    const wrongBvn = await submit({ identityNumber: "99999999999", replacementPhone: "+2348031230003" });
    const unknown = await submit({ oldPhone: "+2348031239999", replacementPhone: "+2348031230004" });
    mem.db.rows("identity_claims").length = 0;
    const noClaim = await submit({ replacementPhone: "+2348031230005" });
    for (const r of [a, wrongBvn, unknown, noClaim]) { expect(r.status).toBe(200); expect(r.body).toEqual(SUBMIT_ANSWER); }
    expect(h.calls.filter(c => c === "open_lost_number_request")).toHaveLength(1); expect(h.openArgs[0]).toEqual({ p_user_id: U, p_replacement: NEW, p_identity_match: true });
  });
  it("the answer never contains a case reference, a status or anything account-specific", async () => {
    const r = await submit(); expect(Object.keys(r.body).sort()).toEqual(["message", "success"]); expect(JSON.stringify(r.body)).not.toMatch(/case|approved|pending|account found|no account|does not exist/i);
  });
  it("format problems are reported plainly (they reveal nothing about accounts): bad number, bad BVN length, missing type, wrong or missing code, same number", async () => {
    expect((await submit({ oldPhone: "abc" })).body.code).toBe("PHONE_INVALID");
    expect((await submit({ identityNumber: "123" })).body.code).toBe("IDENTITY_NUMBER_INVALID");
    expect((await submit({ identityType: "PASSPORT" })).body.code).toBe("IDENTITY_TYPE_INVALID");
    expect((await submit({ otp: "123456" })).body.code).toBe("CODE_INVALID"); expect((await submit({ otp: undefined })).body.code).toBe("CODE_INVALID");
    expect((await submit({ replacementPhone: OLD })).body.code).toBe("SAME_NUMBER");
    expect(h.calls).toEqual([]);
  });
  it("a wrong code never reaches the identity check or the database", async () => { await submit({ otp: "111111" }); expect(h.calls).toEqual([]); });
  it("requests per account and per new number are limited (bounds alerts and staff load)", async () => {
    for (let i = 0; i < 3; i++) expect((await submit({ replacementPhone: `+23480312300${10 + i}` })).status).toBe(200);
    expect((await submit({ replacementPhone: "+2348031230019" })).status).toBe(429);
  });
  it("an ambiguous old number (two accounts) is treated as no account", async () => {
    mem.db.rows("users").push({ id: "22222222-aaaa-bbbb-cccc-000000000002", phone_number: "08031230001" }); await submit(); expect(h.calls).toEqual([]);
  });
});

describe("the request-code and status endpoints", () => {
  it("request-code validates the number and is limited per number", async () => {
    expect((await post("/request-code", { phone: "x" })).status).toBe(400);
    for (let i = 0; i < 5; i++) expect((await post("/request-code", { phone: NEW })).status).toBe(200);
    expect((await post("/request-code", { phone: NEW })).status).toBe(429);
  });
  it("status shows the request only to the number that was verified for it; anyone else gets 'none'", async () => {
    mem.db.rows("account_recovery_cases").push({ id: "case-1", user_id: U, kind: "lost_number", status: "pending", replacement_phone: NEW, opened_at: "2026-11-08T10:00:00Z" });
    expect((await post("/status", { oldPhone: OLD, replacementPhone: NEW, otp: "000000" })).body.state).toBe("pending");
    expect((await post("/status", { oldPhone: OLD, replacementPhone: "+2348031230077", otp: "000000" })).body.state).toBe("none");
    expect((await post("/status", { oldPhone: "+2348031239999", replacementPhone: NEW, otp: "000000" })).body.state).toBe("none");
    expect((await post("/status", { oldPhone: OLD, replacementPhone: NEW, otp: "123456" })).status).toBe(400);
  });
  it("status words an expired approval as expired, and an approved one as ready to finish", async () => {
    approvedCase({ approval_valid_until: new Date(Date.now() - 1000).toISOString() });
    expect((await post("/status", { oldPhone: OLD, replacementPhone: NEW, otp: "000000" })).body.state).toBe("expired");
    mem.db.rows("account_recovery_cases").length = 0; approvedCase();
    const r = await post("/status", { oldPhone: OLD, replacementPhone: NEW, otp: "000000" }); expect(r.body.state).toBe("approved"); expect(String(r.body.message)).toMatch(/24 hours/);
  });
});

describe("completing: the account keeps its identity; only the phone number moves", () => {
  it("claim -> Auth (phone + synthetic email together) -> finish -> end sessions, in that order; nothing else is called", async () => {
    approvedCase(); const r = await complete(); expect([r.status, r.body.completed]).toEqual([200, true]);
    expect(h.calls).toEqual(["begin_lost_number_completion", "find_auth_user_by_phone", "auth.update", "finish_lost_number_completion", "revoke_user_sessions"]);
    expect(h.authUpdates).toEqual([{ id: U, attrs: { phone: "2348031230002", phone_confirm: true, email: "2348031230002@chiuba.local", email_confirm: true } }]);
  });
  it("a real (non-synthetic) email is never overwritten", async () => {
    h.authUsers.set(U, { email: "ada@example.com" }); approvedCase(); await complete();
    expect(h.authUpdates[0].attrs).toEqual({ phone: "2348031230002", phone_confirm: true });
  });
  it("an empty identity left by an abandoned sign-up with the NEW number is removed first; one that belongs to a real account is never touched, and nothing changes", async () => {
    h.strayId = "stray-1"; approvedCase(); await complete(); expect(h.deleted).toEqual(["stray-1"]); expect(h.calls.indexOf("auth.delete")).toBeLessThan(h.calls.indexOf("auth.update"));
    h.calls = []; h.deleted = []; h.authUpdates = []; mem.db.rows("users").push({ id: "stray-2", phone_number: "+2348099999999" }); h.strayId = "stray-2";
    const r = await complete(); expect(r.status).toBe(502); expect(h.deleted).toEqual([]); expect(h.authUpdates).toEqual([]); expect(h.calls).toContain("abort_lost_number_completion"); expect(h.calls).not.toContain("finish_lost_number_completion");
  });
  it.each(["expired", "not_approved", "in_progress", "stale", "replacement_in_use", "replacement_mismatch", "no_account", "same_number"])("the database refusing with '%s' stops everything: no Auth call, no finish, no abort needed", async (outcome) => {
    approvedCase(); h.rpcAnswers.begin_lost_number_completion = { outcome };
    const r = await complete(); expect(r.status).toBeGreaterThanOrEqual(403); expect(r.body.success).toBeUndefined();
    expect(h.calls).toEqual(["begin_lost_number_completion"]); expect(h.authUpdates).toEqual([]);
  });
  it("a replay after success is answered as already done, with no Auth call", async () => {
    approvedCase({ status: "completed" }); h.rpcAnswers.begin_lost_number_completion = { outcome: "already_completed" };
    const r = await complete(); expect([r.status, r.body.completed]).toEqual([200, true]); expect(h.calls).toEqual(["begin_lost_number_completion"]);
  });
  it("if Supabase Auth fails, the claim is released (the approval can be retried), the database number is NOT changed, and the customer is told to retry", async () => {
    approvedCase(); h.authFails = true; const r = await complete();
    expect([r.status, r.body.code]).toEqual([502, "LOST_NUMBER_RETRY"]); expect(h.calls).toContain("abort_lost_number_completion"); expect(h.calls).not.toContain("finish_lost_number_completion"); expect(h.calls).not.toContain("revoke_user_sessions");
  });
  it("one transient database failure at the last step is retried immediately; two failures release the claim and nothing is reported as done", async () => {
    approvedCase(); h.finishFails = 1; expect((await complete()).status).toBe(200);
    h.calls = []; h.finishFails = 2; const r = await complete(); expect(r.status).toBe(502); expect(h.calls.filter(c => c === "finish_lost_number_completion")).toHaveLength(2); expect(h.calls).toContain("abort_lost_number_completion"); expect(h.calls).not.toContain("revoke_user_sessions");
  });
  it("without an approved case, for a different replacement number, for an unknown or wrong account, or with a wrong code: not ready, nothing touched", async () => {
    expect((await complete()).body.code).toBe("NOT_READY");
    approvedCase({ replacement_phone: "+2348031230077" }); expect((await complete()).body.code).toBe("NOT_READY");
    expect((await complete({ oldPhone: "+2348031239999" })).body.code).toBe("NOT_READY");
    expect((await complete({ otp: "123456" })).body.code).toBe("CODE_INVALID");
    expect(h.calls).toEqual([]);
  });
  it("a case that is only pending (not approved) cannot be completed", async () => { mem.db.rows("account_recovery_cases").push({ id: "case-1", user_id: U, kind: "lost_number", status: "pending", replacement_phone: NEW, opened_at: "2026-11-08T10:00:00Z" }); expect((await complete()).body.code).toBe("NOT_READY"); expect(h.calls).toEqual([]); });
});

describe("customers are told (without changing any outcome)", () => {
  it("a matched request warns the account's channels and acknowledges the new number; an unmatched one sends ONLY the same acknowledgement", async () => {
    await submit(); expect(h.notes.map(n => n.event)).toEqual(["request_received", "request_ack"]);
    expect(h.notes[0]).toMatchObject({ userId: U, caseId: "case-1" }); expect(h.notes[1]).toMatchObject({ userId: null, replacementPhone: NEW });
    h.notes = []; await submit({ identityNumber: "99999999999", replacementPhone: "+2348031230003" }); expect(h.notes.map(n => n.event)).toEqual(["request_ack"]);
  });
  it("completion tells the OLD number (holderPhone) and the new one; a messaging failure changes nothing about the result", async () => {
    approvedCase(); h.notifyThrows = true; const r = await complete();
    expect([r.status, r.body.completed]).toEqual([200, true]); expect(h.notes[0]).toMatchObject({ event: "completed", userId: U, caseId: "case-1", replacementPhone: NEW, holderPhone: OLD });
  });
  it("nothing is sent when completion is refused or fails", async () => {
    approvedCase(); h.rpcAnswers.begin_lost_number_completion = { outcome: "expired" }; await complete();
    h.authFails = true; h.rpcAnswers.begin_lost_number_completion = { outcome: "ready" }; await complete(); expect(h.notes).toEqual([]);
  });
});

describe("what this journey can never touch (source guards)", () => {
  const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "routes", "lostNumber.ts"), "utf8");
  const mig = fs.readFileSync(path.join(__dirname, "..", "..", "..", "supabase", "migrations", "20261108150000_lost_number_recovery.sql"), "utf8");
  it("the route reads/writes no money, PIN, device or group table, and signs nobody in", () => {
    expect(src).not.toMatch(/\.from\("(accounts|ledger_entries|transactions|account_pins|group_members|groups|devices|wallet)/);
    expect(src).not.toMatch(/signInWith|createSession|generateLink|access_token|ledger|debitAccount|creditAccount|transferBetweenAccounts/);
    expect([...new Set([...src.matchAll(/\.rpc\("([a-z_]+)"/g)].map(m => m[1]))].sort()).toEqual(["abort_lost_number_completion", "begin_lost_number_completion", "find_auth_user_by_phone", "finish_lost_number_completion", "open_lost_number_request", "revoke_user_sessions"]);
  });
  it("the database functions change only the phone number fields, session proofs, phone-change requests and the case; never the PIN or any financial table", () => {
    for (const t of ["account_pins", "accounts", "ledger_entries", "transactions", "group_members", "groups", "devices", "identity_claims"]) expect(mig, t).not.toMatch(new RegExp(`(UPDATE|DELETE FROM|INSERT INTO)\\s+public\\.${t}\\b`));
    expect([...mig.matchAll(/UPDATE\s+public\.(\w+)/g)].map(m => m[1]).sort().filter((v, i, a) => a.indexOf(v) === i)).toEqual(["account_recovery_cases", "auth_session_proofs", "phone_change_requests", "profiles", "users"]);
  });
  it("completion requires two approvals inside the database function itself, not only in the UI", () => { expect(mig).toMatch(/jsonb_array_length\(r\.approvals\) < 2 OR r\.required_approvals < 2/); });
});

describe("the requesting phone (Wave 10)", () => {
  const seed = (o: Record<string, unknown> = {}) => mem.db.rows("account_recovery_cases").push({ id: "case-1", user_id: U, kind: "lost_number", status: "pending", device_id: null, opened_by_admin: null, checks: {}, ...o });
  const row = () => mem.db.rows("account_recovery_cases")[0] as any;
  it("records the verified phone and shows its reference, the same whether or not an account matched", async () => {
    seed(); const r = await submit({ deviceProof: proofFrom(PHONE) }); expect(r.body.phoneReference).toBe(PHONE_ID.slice(0, 8)); expect(row().device_id).toBe(PHONE_ID);
    const unknown = await submit({ oldPhone: "+2348031239999", deviceProof: proofFrom(PHONE) }); expect(unknown.body).toEqual(r.body);
  });
  it("a proof signed for another number, or tampered with, is refused", async () => {
    seed(); expect((await submit({ deviceProof: proofFrom(PHONE, "+2348031230099") })).body.code).toBe("DEVICE_PROOF_INVALID");
    expect((await submit({ deviceProof: { ...proofFrom(PHONE), signature: "0".repeat(128) } })).body.code).toBe("DEVICE_PROOF_INVALID"); expect(row().device_id).toBeNull();
  });
  it.each([["another phone", () => ({ deviceProof: proofFrom(OTHER_PHONE) })], ["an unidentified phone", () => ({})]])("%s asking again is recorded as competing and does not replace the first", async (_n, extra) => {
    seed({ device_id: PHONE_ID }); h.rpcAnswers.open_lost_number_request = { outcome: "existing", case_id: "case-1" };
    await submit(extra()); expect(row().device_id).toBe(PHONE_ID); expect(row().checks.competing_requests).toHaveLength(1);
  });
  it("only the phone that asked can finish", async () => {
    for (const o of [{ deviceProof: proofFrom(OTHER_PHONE) }, { deviceProof: undefined }]) { mem.db.rows("account_recovery_cases").length = 0; approvedCase(); expect((await complete(o)).body.code).toBe("NOT_READY"); }
    expect(h.calls).toEqual([]);
  });
  it("is refused if the account has been used with its PIN since the request", async () => {
    approvedCase(); mem.db.rows("auth_session_proofs").push({ user_id: U, pin_verified_at: new Date().toISOString() }); expect((await complete()).body.code).toBe("NOT_READY"); expect(h.calls).toEqual([]);
  });
});

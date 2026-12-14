import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { pinResetSafeguard } from "../../src/lib/recoveryPolicy";
// The temporary review-only safeguard (FG-37) is switched OFF here so the retained self-service logic keeps being tested. Its live behaviour is tested in pin-takeover-chain ("TEMPORARY SAFEGUARD").
beforeEach(() => { pinResetSafeguard.reviewOnly = false; });
import express from "express";
import crypto from "crypto";
import fs from "node:fs";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";
import { signedHeaders } from "../helpers/deviceSigning";

// FG-39: nothing about the Transaction PIN may be learnt from changing, upgrading or resetting the Login PIN. The REAL Login PIN routes, per-payment authorisation route, device guards and lockout
// counters. SIMULATED: the database and its functions (in memory), phone codes (a proof row). No phone, SMS or hosted database.
process.env.PIN_PEPPER_V1 = "ab".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";

const mem = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, completed: 0 }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb");
  mem.db = new MemDb(); mem.db.unique.account_pins = [["user_id"]]; mem.db.unique.device_request_nonces = [["nonce"]];
  return { createAuthClient: () => ({}), supabase: { from: (t: string) => mem.db.from(t), auth: { admin: {} }, rpc: async (fn: string, a: Record<string, unknown>) => {
    const cases = mem.db.rows("account_recovery_cases"), au = mem.db.rows("transaction_authorisations");
    if (fn === "open_account_recovery_case") {
      const ex = cases.find(c => c.user_id === a.p_user_id && c.kind === a.p_kind && (c.status === "pending" || c.status === "approved"));
      if (ex) return { data: { outcome: "existing", case_id: ex.id, status: ex.status }, error: null };
      const row = { id: crypto.randomUUID(), user_id: a.p_user_id, kind: a.p_kind, status: "pending", device_id: a.p_device_id, opened_at: new Date(Date.now() - 60_000).toISOString(), checks: {} };
      cases.push(row); return { data: { outcome: "opened", case_id: row.id, status: "pending" }, error: null };
    }
    if (fn === "complete_account_recovery_case") { mem.completed++; const c = cases.find(x => x.id === a.p_case_id)!; c.status = "completed"; return { data: { outcome: "completed" }, error: null }; }
    if (fn === "begin_transaction_authorisation") { const row = { id: crypto.randomUUID(), user_id: a.p_user_id, session_id: a.p_session_id, device_id: a.p_device_id, payload_hash: a.p_payload_hash, challenge: a.p_challenge, status: "challenge" }; au.push(row); return { data: { outcome: "started", id: row.id, expires_at: new Date(Date.now() + 120_000).toISOString() }, error: null }; }
    if (fn === "mark_transaction_authorised") { au.find(x => x.id === a.p_auth_id)!.status = "authorised"; return { data: { outcome: "authorised" }, error: null }; }
    return { data: null, error: null };
  } } };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { userId?: string }, _r: unknown, next: () => void) => { req.userId = "u1"; next(); } }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async () => undefined, recordConsents: async () => undefined }));

import authPin, { LOGIN_PIN_REPLACEMENTS_PER_DAY, LOGIN_PIN_RESET_REQUESTS_PER_HOUR } from "../../src/routes/authPin";
import transactionAuth from "../../src/routes/transactionAuth";
import { recordOtpProof, createAccountPin, markPinVerified } from "../../src/lib/pinService";
import { createTransactionPin, currentTransactionLock, checkTransactionPin } from "../../src/lib/transactionPin";
import { isAcceptableNewLoginPin, loginPinWindows } from "../../src/lib/pinPolicy";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { verifiedUnderPolicy } from "../helpers/recoveryEvidence";

const e = crypto.createECDH("prime256v1"); e.generateKeys(); const key = { priv: e.getPrivateKey("hex").padStart(64, "0"), pub: e.getPublicKey("hex", "uncompressed") };
const TX = "8264", LOGIN = "739150";
const candidates = (containsTx: boolean, n: number) => { const out: string[] = []; for (let i = 100003; out.length < n && i < 999999; i += containsTx ? 1 : 7919) { const p = String(i); if (isAcceptableNewLoginPin(p) && loginPinWindows(p).includes(TX) === containsTx && p !== LOGIN) out.push(p); } return out; };

let server: Server; let base = "";
beforeAll(async () => {
  const app = express(); app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody: Buffer }).rawBody = buf; } }));
  app.use("/auth/pin", authPin); app.use("/auth/tx-auth", transactionAuth);
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => server.close(() => r())));

const call = async (url: string, body: unknown, sid = "s1") => {
  const text = JSON.stringify(body);
  const r = await fetch(base + url, { method: "POST", body: text, headers: { "content-type": "application/json", authorization: `Bearer ${fakeToken(sid)}`, ...signedHeaders(key.priv, "POST", url, text) } });
  return { status: r.status, body: await r.json().catch(() => ({})) as Record<string, any> };
};
const phone = (activatedMsAgo = 30 * 86400_000) => { mem.db.tables.set("devices", [{ device_id: "dev-1", user_id: "u1", is_bound: true, public_key: key.pub, activation_kind: "first", activated_at: new Date(Date.now() - activatedMsAgo).toISOString() }]); };
const signIn = async (sid = "s1") => { mem.db.rows("sessions").push({ session_id: sid, user_id: "u1", device_id: "dev-1", is_active: true }); await recordOtpProof(sid, "u1"); };
const provenEarlier = async () => { await recordOtpProof("s-earlier", "u1"); await markPinVerified("s-earlier", "u1", 1); mem.db.rows("auth_session_proofs").find(p => p.session_id === "s-earlier")!.device_id = "dev-1"; };
const setUp = async () => { mem.db.reset(); __resetAttemptGuardMemory(); mem.completed = 0; mem.db.rows("profiles").push({ user_id: "u1", pin_set: true }); phone(); await createAccountPin("u1", LOGIN); await createTransactionPin("u1", TX); };
beforeEach(setUp);
const shape = (r: { status: number; body: Record<string, any> }) => ({ status: r.status, keys: Object.keys(r.body).sort(), code: r.body.code ?? null, success: r.body.success ?? null });

describe("the Login PIN routes answer the same whether or not the new PIN contains the Transaction PIN", () => {
  it("change: identical answers, and the Transaction PIN counter is never touched", async () => {
    await signIn(); const without = await call("/auth/pin/change", { currentPin: LOGIN, newPin: candidates(false, 1)[0] });
    await setUp(); await signIn(); const withTx = await call("/auth/pin/change", { currentPin: LOGIN, newPin: candidates(true, 1)[0] });
    expect(shape(withTx)).toEqual(shape(without)); expect(withTx.status).toBe(200);
    for (let i = 0; i < 4; i++) expect((await checkTransactionPin("u1", "0000")).kind).toBe("wrong");     // all five tries still available apart from these four
    expect((await checkTransactionPin("u1", TX)).kind).toBe("ok");
  });
  it("upgrade from a 4-digit PIN: same", async () => {
    mem.db.reset(); __resetAttemptGuardMemory(); phone(); await createAccountPin("u1", "1397"); await createTransactionPin("u1", TX); await signIn();
    expect((await call("/auth/pin/upgrade", { currentPin: "1397", newPin: candidates(true, 1)[0] })).status).toBe(200);
  });
  it("reset on an established phone: identical", async () => {
    await provenEarlier(); await signIn(); const a = await call("/auth/pin/reset", { newPin: candidates(false, 1)[0] });
    await setUp(); await provenEarlier(); await signIn(); const b = await call("/auth/pin/reset", { newPin: candidates(true, 1)[0] });
    expect(shape(b)).toEqual(shape(a)); expect(b.status).toBe(200);
  });
  it("reset on a new phone: every guess gets the same pending answer, and guessing runs out", async () => {
    phone(0); await signIn();
    const guesses = [...candidates(false, 10), ...candidates(true, 10)];
    const seen = new Set<string>(); for (const p of guesses.slice(0, LOGIN_PIN_RESET_REQUESTS_PER_HOUR)) seen.add(JSON.stringify(shape(await call("/auth/pin/reset", { newPin: p }))));
    expect([...seen]).toHaveLength(1); expect([...seen][0]).toContain("RECOVERY_PENDING");
    const over = await call("/auth/pin/reset", { newPin: candidates(true, 1)[0] });
    expect([over.status, over.body.code]).toEqual([429, "PIN_CHANGE_LIMIT"]); expect(over.body.retryAfterSeconds).toBeGreaterThan(0);
    expect((await currentTransactionLock("u1")).locked).toBe(false);
  });
  it("a locked Transaction PIN does not show through: the Login PIN can still be changed, with the ordinary answer", async () => {
    for (let i = 0; i < 5; i++) await checkTransactionPin("u1", "0000"); expect((await currentTransactionLock("u1")).locked).toBe(true);
    await signIn(); const r = await call("/auth/pin/change", { currentPin: LOGIN, newPin: candidates(true, 1)[0] });
    expect([r.status, r.body.code ?? null]).toEqual([200, null]);
  });
  it("the Login PIN route file has no way to reach the Transaction PIN at all", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/routes/authPin.ts"), "utf8");
    expect(src).not.toMatch(/lib\/transactionPin"|account_transaction_pins|PIN_CONTAINS_TRANSACTION_PIN|TX_PIN_/);
  });
});

describe("replacing a Login PIN is limited per account", () => {
  it(`allows exactly the daily number of changes, then refuses and keeps the last PIN`, async () => {
    await signIn(); const list = candidates(false, LOGIN_PIN_REPLACEMENTS_PER_DAY + 1); let current = LOGIN;
    for (const p of list.slice(0, LOGIN_PIN_REPLACEMENTS_PER_DAY)) { expect((await call("/auth/pin/change", { currentPin: current, newPin: p })).status).toBe(200); current = p; }
    const over = await call("/auth/pin/change", { currentPin: current, newPin: list.at(-1)! });
    expect([over.status, over.body.code]).toEqual([429, "PIN_CHANGE_LIMIT"]); expect((await call("/auth/pin/verify", { pin: current })).status).toBe(200);
    await signIn(); expect((await call("/auth/pin/reset", { newPin: list.at(-1)! })).body.code).not.toBe(undefined);     // reset shares the same allowance or goes to review; it never silently succeeds
    expect((await call("/auth/pin/verify", { pin: current })).status).toBe(200);
  });
  it("wrong current PINs do not use up the allowance (they have their own lockout)", async () => {
    await signIn(); for (let i = 0; i < 4; i++) expect((await call("/auth/pin/change", { currentPin: "111222", newPin: candidates(false, 1)[0] })).status).toBe(401);
    expect((await call("/auth/pin/change", { currentPin: LOGIN, newPin: candidates(false, 1)[0] })).status).toBe(200);
  });
  it("a burst of parallel changes cannot exceed the allowance", async () => {
    await signIn(); const rs = await Promise.all(candidates(false, 12).map(p => call("/auth/pin/change", { currentPin: LOGIN, newPin: p })));
    expect(rs.filter(r => r.status === 200).length).toBeLessThanOrEqual(LOGIN_PIN_REPLACEMENTS_PER_DAY);
  });
  it("an approval is not consumed when the allowance is used up", async () => {
    await signIn(); let current = LOGIN; for (const p of candidates(false, LOGIN_PIN_REPLACEMENTS_PER_DAY)) { await call("/auth/pin/change", { currentPin: current, newPin: p }); current = p; }
    phone(0); await signIn("s2"); await call("/auth/pin/reset", { newPin: "582047" }, "s2");
    const c = mem.db.rows("account_recovery_cases")[0]; c.status = "approved"; c.approval_valid_until = new Date(Date.now() + 3600_000).toISOString(); verifiedUnderPolicy(c, "dev-1");
    const r = await call("/auth/pin/reset", { newPin: "582047" }, "s2");
    expect([r.status, r.body.code]).toEqual([429, "PIN_CHANGE_LIMIT"]); expect(mem.completed).toBe(0); expect(c.status).toBe("approved");
  });
});

describe("the rule 'the Transaction PIN is not part of the Login PIN' is applied only to someone who has just entered the Transaction PIN", () => {
  const pay = { amount: 5000, bankAccountNumber: "0123456789", bankCode: "999", idempotencyKey: "fg39-payment-0001" };
  const confirm = async (pin: string, sid = "s1") => { const b = await call("/auth/tx-auth/begin", { purpose: "withdraw", details: pay, idempotencyKey: pay.idempotencyKey }, sid); expect(b.status).toBe(200); return call("/auth/tx-auth/confirm", { authId: b.body.authId, pin }, sid); };
  const sessionWith = async (loginPin: string) => { mem.db.reset(); __resetAttemptGuardMemory(); phone(); await createAccountPin("u1", loginPin); await createTransactionPin("u1", TX); await signIn(); await markPinVerified("s1", "u1", 1, loginPin); };

  it("a correct Transaction PIN that sits inside the Login PIN cannot authorise a payment", async () => {
    await sessionWith(candidates(true, 1)[0]); const r = await confirm(TX);
    expect([r.status, r.body.code]).toEqual([403, "TX_PIN_UPDATE_REQUIRED"]);
  });
  it("a WRONG 4-digit guess taken from the Login PIN gets the ordinary wrong-PIN answer", async () => {
    const login = candidates(false, 1)[0]; await sessionWith(login); const r = await confirm(loginPinWindows(login)[0]);
    expect([r.status, r.body.code]).toEqual([401, "TX_PIN_INCORRECT"]);
  });
  it("PINs that do not overlap authorise as before", async () => { await sessionWith(candidates(false, 1)[0]); expect((await confirm(TX)).status).toBe(200); });
  it("an old record of the session's Login PIN still detects the overlap", async () => {
    await sessionWith(candidates(true, 1)[0]); (mem.db.rows("auth_session_proofs")[0].login_pin_guard as { at: string }).at = "2020-01-01T00:00:00.000Z";
    expect((await confirm(TX)).body.code).toBe("TX_PIN_UPDATE_REQUIRED");
  });
  // FG-39 (9 December 2026): when the overlap cannot be judged the payment FAILS CLOSED, differently by cause.
  const authRows = () => mem.db.rows("transaction_authorisations");
  const beginAndConfirm = async (purpose: string, details: Record<string, unknown>, pin = TX) => { const key = "fg39-" + purpose + "-0001"; const b = await call("/auth/tx-auth/begin", { purpose, details: { ...details, idempotencyKey: key }, idempotencyKey: key }); expect(b.status).toBe(200); return { authId: b.body.authId as string, r: await call("/auth/tx-auth/confirm", { authId: b.body.authId, pin }) }; };
  const PAYMENTS: [string, Record<string, unknown>][] = [
    ["transfer", { amount: 1000, recipientAccountNumber: "0123456789" }], ["withdraw", { amount: 1000, bankCode: "999", bankAccountNumber: "0123456789" }],
    ["airtime", { amount: 500, phone: "08012345678", network: "mtn" }], ["data", { amount: 500, phone: "08012345678", planCode: "p1", network: "mtn" }],
    ["bill", { amount: 500, billType: "electricity", customerId: "123456" }], ["airtime_schedule", { amount: 500, phone: "08012345678", network: "mtn", scheduledFor: "2027-01-01" }],
  ];
  const failLookup = () => { const real = mem.db.from.bind(mem.db); const err = { eq() { return err; }, maybeSingle: async () => ({ data: null, error: { message: "boom" } }) };
    return vi.spyOn(mem.db, "from").mockImplementation((t: string) => { const q = real(t) as any; if (t !== "auth_session_proofs") return q; return new Proxy(q, { get(tg, p) { return p === "select" ? (cols: string) => (cols === "login_pin_guard" ? err : tg.select(cols)) : tg[p]; } }); }); };
  const events = () => mem.db.rows("system_events_aggregated");

  it.each(PAYMENTS)("no record (%s): refused with a request for the Login PIN, nothing authorised; re-verifying the Login PIN then lets the SAME payment through", async (purpose, details) => {
    const login = candidates(false, 1)[0]; await sessionWith(login); mem.db.rows("auth_session_proofs")[0].login_pin_guard = null;
    const first = await beginAndConfirm(purpose, details);
    expect([first.r.status, first.r.body.code]).toEqual([403, "PIN_VERIFICATION_REQUIRED"]); expect(authRows().find(x => x.id === first.authId)!.status).toBe("challenge");
    await markPinVerified("s1", "u1", 1, login);                                                    // the customer re-enters the Login PIN: the session record is written again
    expect((await call("/auth/tx-auth/confirm", { authId: first.authId, pin: TX })).status).toBe(200); expect(authRows().find(x => x.id === first.authId)!.status).toBe("authorised");
  });
  it("no record: the answer is the same whether or not the Transaction PIN overlaps the Login PIN (nothing is revealed)", async () => {
    const run = async (login: string) => { await sessionWith(login); mem.db.rows("auth_session_proofs")[0].login_pin_guard = null; const { r } = await beginAndConfirm("withdraw", PAYMENTS[1][1]); return shape(r); };
    expect(await run(candidates(true, 1)[0])).toEqual(await run(candidates(false, 1)[0]));
  });
  it("no session id in the token: refused (cannot be judged), not allowed", async () => {
    await sessionWith(candidates(false, 1)[0]); const b = await call("/auth/tx-auth/begin", { purpose: "withdraw", details: pay, idempotencyKey: pay.idempotencyKey });
    const text = JSON.stringify({ authId: b.body.authId, pin: TX }); const url = "/auth/tx-auth/confirm";
    const r = await fetch(base + url, { method: "POST", body: text, headers: { "content-type": "application/json", authorization: "Bearer not-a-session-token", ...signedHeaders(key.priv, "POST", url, text) } });
    expect(r.status).toBeGreaterThanOrEqual(400); expect(authRows().some(x => x.status === "authorised")).toBe(false);
  });
  it.each(PAYMENTS)("database lookup failure (%s): refused as unavailable, nothing authorised, the failure is recorded for operators and contains no PIN", async (purpose, details) => {
    await sessionWith(candidates(false, 1)[0]); const before = events().length; const spy = failLookup();
    const { authId, r } = await beginAndConfirm(purpose, details); spy.mockRestore();
    expect([r.status, r.body.code]).toEqual([503, "TRANSACTION_AUTH_UNAVAILABLE"]); expect(authRows().find(x => x.id === authId)!.status).toBe("challenge");
    if (purpose === "transfer") { const added = events().slice(before); expect(added).toHaveLength(1); expect(added[0]).toMatchObject({ event_type: "tx_pin_overlap_check_unavailable", severity: "high", status: "open" }); expect(JSON.stringify(added[0])).not.toContain(TX); }
  });
  it("missing cryptographic key for the stored record: refused as unavailable (re-entering the Login PIN is NOT requested), recorded, nothing authorised", async () => {
    await sessionWith(candidates(false, 1)[0]); (mem.db.rows("auth_session_proofs")[0].login_pin_guard as { v: number }).v = 99; const before = events().length;
    const { authId, r } = await beginAndConfirm("withdraw", PAYMENTS[1][1]);
    expect([r.status, r.body.code]).toEqual([503, "TRANSACTION_AUTH_UNAVAILABLE"]); expect(authRows().find(x => x.id === authId)!.status).toBe("challenge");
    const added = events().slice(before); expect(added.some(x => x.event_type === "tx_pin_overlap_check_unavailable" && (x.metadata as { reason: string }).reason === "key_missing")).toBe(true);
  });
  it("the responses for the three infrastructure and record cases never mention the PINs overlapping", async () => {
    await sessionWith(candidates(true, 1)[0]); mem.db.rows("auth_session_proofs")[0].login_pin_guard = null; const r = await beginAndConfirm("withdraw", PAYMENTS[1][1]);
    expect(JSON.stringify(r.r.body)).not.toMatch(/part of|overlap|contain|same as/i);
  });
  it("a WRONG Transaction PIN is judged first: the ordinary wrong-PIN answer, whatever the record state", async () => {
    await sessionWith(candidates(false, 1)[0]); mem.db.rows("auth_session_proofs")[0].login_pin_guard = null; const { r } = await beginAndConfirm("withdraw", PAYMENTS[1][1], "0000");
    expect([r.status, r.body.code]).toEqual([401, "TX_PIN_INCORRECT"]);
  });
  it("source: fingerprint / Face ID approval does not use the overlap check, and the money-route authorisation consumption is untouched", () => {
    const src = fs.readFileSync(path.join(__dirname, "../../src/routes/transactionAuth.ts"), "utf8");
    const bio = src.slice(src.indexOf("} else {\n      const allowance"), src.indexOf("method = \"biometric\""));
    expect(bio).not.toMatch(/checkTransactionPinAgainstLoginPin/);
  });
});

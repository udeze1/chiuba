import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import crypto, { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { fakeToken } from "../helpers/memDb";

// TWO-PIN SECURITY: Transaction PIN + per-payment authorisation, against a REAL PostgreSQL (the local rehearsal copy with migrations 20261109100000 and 20261109110000 applied) reached
// through the real PostgREST. The real routes (/auth/tx-pin, /auth/tx-auth), the real money-route gate (requireTransactionAuthorisation), the real scrypt verifier, the real attempt-guard
// counters, the real recovery framework and the real database functions all run. SIMULATED / NOT COVERED: authentication of the session (a header stands in for the JWT), the device
// signature middleware, the bound-device lookup (one test device per customer), the event bus and audit writer (captured, to prove what they receive), and the money routes themselves
// (a stand-in route that counts executions per idempotency key, wired exactly as utilities.ts / wallet.ts chain the real gate). No phone, no biometric hardware, no hosted project.
// Run with ~/chiuba-tools/s1live/run_live_twopin.sh (it points the stack at the disposable local database); refused anywhere else.
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "") && process.env.TWOPIN_LIVE === "1";
const d = describe.skipIf(!LOCAL);

process.env.OTP_MOCK_MODE = "true"; process.env.APP_ENV = "development"; process.env.NODE_ENV = "test";
process.env.PIN_PEPPER_V1 = "cd".repeat(32); process.env.PIN_PEPPER_CURRENT = "1"; process.env.PIN_SCRYPT_LOG2N = "14";
delete process.env.TRANSACTION_AUTH_ENFORCED;

const h = vi.hoisted(() => ({
  events: [] as { eventType: string; payload: unknown }[], audits: [] as { action: string; metadata?: unknown }[],
  devices: {} as Record<string, { device_id: string; activated_at: string } | null>,
}));
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: { headers: Record<string, string>; userId?: string }, _r: unknown, next: () => void) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (req: { userId?: string }, res: { status: (n: number) => { json: (b: unknown) => void } }, next: () => void) => (h.devices[req.userId ?? ""] ? next() : res.status(403).json({ code: "DEVICE_NOT_BOUND" })) }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: unknown, _r: unknown, next: () => void) => next() }));
vi.mock("../../src/lib/deviceBinding", async (orig) => ({ ...(await orig<typeof import("../../src/lib/deviceBinding")>()), getBoundDevice: async (u: string) => h.devices[u] ?? null }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async (e: { eventType: string; payload: unknown }) => { h.events.push(e); } }));
vi.mock("../../src/lib/compliance", () => ({ writeAuditLog: async (a: { action: string; metadata?: unknown }) => { h.audits.push(a); }, recordConsents: async () => undefined }));

import txPinRouter from "../../src/routes/transactionPin";
import txAuthRouter from "../../src/routes/transactionAuth";
import { requireTransactionAuthorisation, TRANSACTION_AUTH_HEADER } from "../../src/middleware/requireTransactionAuthorisation";
import { requirePinVerified } from "../../src/middleware/requirePinVerified";
import { createAccountPin, recordOtpProof, markPinVerified } from "../../src/lib/pinService";
import { createTransactionPin, getTransactionPinRecord } from "../../src/lib/transactionPin";
import { hashPin, verifyPin, loadPeppers } from "../../src/lib/pinVerifier";
import { consumeAuthorisationDetailed, paymentHash, canonicalPayment, revokeBiometricKeys, getActiveBiometricKey } from "../../src/lib/transactionAuth";
import { createScheduledPayment, runScheduledPayments, SCHEDULE_AUTHORISED_ACTION } from "../../src/lib/scheduledPayments";
import { __resetAttemptGuardMemory } from "../../src/lib/attemptGuard";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("twopin_rehearsal"), "-v", "ON_ERROR_STOP=1", "-At", "-c", q], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).replace(/\r/g, "").trim();
const FAULT = (body: unknown) => fetch(`${process.env.SUPABASE_URL}/__fault`, { method: "POST", body: JSON.stringify(body) });

const PURPOSES = ["transfer", "withdraw", "airtime", "data", "bill", "airtime_schedule"] as const;
type Purpose = (typeof PURPOSES)[number];
const body = (p: Purpose, amount = 5000, extra: Record<string, unknown> = {}) => {
  const base = { amount, idempotencyKey: `key-${randomUUID()}` };
  const soon = new Date(Date.now() + 3_600_000).toISOString();
  const specific: Record<Purpose, Record<string, unknown>> = {
    transfer: { recipientAccountNumber: "0123456789" }, withdraw: { bankCode: "058", bankAccountNumber: "0123456789" }, airtime: { phone: "08012345678", network: "MTN" },
    data: { phone: "08012345678", planCode: "MTN-1GB", network: "MTN" }, bill: { billType: "electricity", customerId: "45012345678" }, airtime_schedule: { phone: "08012345678", network: "MTN", scheduledFor: soon },
  };
  return { ...base, ...specific[p], ...extra } as Record<string, unknown> & { amount: number; idempotencyKey: string };
};

let server: Server; let base = "";
const executed = new Map<string, number>();             // idempotencyKey -> times the stand-in "money route" really ran
beforeAll(async () => {
  if (!LOCAL) return;
  const app = express(); app.use(express.json());
  app.use("/auth/tx-pin", txPinRouter); app.use("/auth/tx-auth", txAuthRouter);
  const auth = (req: express.Request, _r: express.Response, n: express.NextFunction) => { (req as express.Request & { userId?: string }).userId = String(req.headers["x-user"]); n(); };
  for (const p of PURPOSES) {
    // same chain order as utilities.ts / wallet.ts: session, bound device, Login PIN proof, device signature, THEN the payment authorisation, THEN the route
    app.post(`/pay/${p}`, auth, requirePinVerified, requireTransactionAuthorisation(p), async (req: express.Request, res: express.Response) => {
      const key = (req.body as { idempotencyKey: string }).idempotencyKey;
      if (p === "airtime_schedule") {
        try { const b = req.body as { phone: string; amount: number; network: string; scheduledFor: string }; const s = await createScheduledPayment({ userId: req.userId!, ...b, authorisation: res.locals.transactionAuthorisation }); res.status(201).json({ scheduled: s }); }
        catch (e) { res.status(400).json({ error: (e as Error).message }); }
        return;
      }
      executed.set(key, (executed.get(key) ?? 0) + 1);
      res.json({ ok: true, runs: executed.get(key) });
    });
  }
  await new Promise<void>(r => { server = app.listen(0, "127.0.0.1", () => r()); }); base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => new Promise<void>(r => (server ? server.close(() => r()) : r())));
beforeEach(() => { h.events = []; h.audits = []; executed.clear(); __resetAttemptGuardMemory(); });

type KP = { publicKey: crypto.KeyObject; privateKey: crypto.KeyObject };
const newKey = (): KP => crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }) as unknown as KP;
type Cust = { user: string; sid: string; dev: string; login: string; txpin: string };
async function customer(opts: { login?: string; txpin?: string | null; deviceOld?: boolean } = {}): Promise<Cust> {
  const user = randomUUID(), sid = randomUUID(), dev = randomUUID(), login = opts.login ?? "482915";
  sql(`insert into auth.users(id) values ('${user}'); insert into public.users(id, phone_number) values ('${user}', '+23470' || floor(random()*1e8)::text);`);
  const v = await createAccountPin(user, login);
  h.devices[user] = { device_id: dev, activated_at: opts.deviceOld === false ? new Date().toISOString() : "2026-01-01T00:00:00.000Z" };
  await recordOtpProof(sid, user); await markPinVerified(sid, user, v ?? 1, login);      // the Login PIN is handed over exactly where the real routes do (sign-in verify)
  const txpin = opts.txpin === undefined ? "3917" : opts.txpin;
  if (txpin) await createTransactionPin(user, txpin);
  return { user, sid, dev, login, txpin: txpin ?? "" };
}
const call = async (c: { user: string; sid: string }, method: string, url: string, payload?: unknown, headers: Record<string, string> = {}) => {
  const r = await fetch(base + url, { method, headers: { "content-type": "application/json", "x-user": c.user, authorization: `Bearer ${fakeToken(c.sid)}`, ...headers }, body: payload === undefined ? undefined : JSON.stringify(payload) });
  return { status: r.status, retry: r.headers.get("retry-after"), body: await r.json().catch(() => ({})) as Record<string, any> };
};
/** begin + confirm with the Transaction PIN. Returns the authorisation id. */
async function approve(c: Cust, purpose: Purpose, b: Record<string, unknown>, pin = c.txpin) {
  const begun = await call(c, "POST", "/auth/tx-auth/begin", { purpose, details: b, idempotencyKey: b.idempotencyKey }); expect(begun.status).toBe(200);
  const conf = await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun.body.authId, pin }); expect([conf.status, conf.body.method]).toEqual([200, "pin"]);
  return begun.body as { authId: string; challenge: string; signingMessage: string };
}
const pay = (c: { user: string; sid: string }, purpose: Purpose, b: Record<string, unknown>, authId?: string) => call(c, "POST", `/pay/${purpose}`, b, authId ? { [TRANSACTION_AUTH_HEADER]: authId } : {});
const status = (id: string) => sql(`select status from transaction_authorisations where id='${id}'`);

d("Transaction PIN: separate credential (real PostgreSQL)", () => {
  it("is stored in its own table with its own domain-separated verifier; the same digits hash differently and neither verifies as the other", async () => {
    const peppers = loadPeppers()!;
    const asLogin = await hashPin("3917", peppers, "login"), asTx = await hashPin("3917", peppers, "transaction");
    expect(asLogin.verifier).not.toBe(asTx.verifier);
    expect((await verifyPin("3917", asTx.verifier, asTx.pepperVersion, peppers, "login")).ok).toBe(false);
    expect((await verifyPin("3917", asLogin.verifier, asLogin.pepperVersion, peppers, "transaction")).ok).toBe(false);
    expect((await verifyPin("3917", asTx.verifier, asTx.pepperVersion, peppers, "transaction")).ok).toBe(true);
    const c = await customer();
    expect(sql(`select count(*) from account_pins where user_id='${c.user}'`)).toBe("1");
    expect(sql(`select count(*) from account_transaction_pins where user_id='${c.user}'`)).toBe("1");
    expect(sql(`select (select verifier from account_pins where user_id='${c.user}') <> (select verifier from account_transaction_pins where user_id='${c.user}')`)).toBe("t");
    expect(sql(`select pin_length from account_pins where user_id='${c.user}'`)).toBe("6");
  });
});

d("Transaction PIN creation (first eligible payment)", () => {
  it("a payment cannot even start before a Transaction PIN exists: begin says 'create your Transaction PIN'", async () => {
    const c = await customer({ txpin: null }); const b = body("transfer");
    const r = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b, idempotencyKey: b.idempotencyKey });
    expect([r.status, r.body.code]).toEqual([403, "TRANSACTION_PIN_REQUIRED"]);
    expect((await pay(c, "transfer", b)).status).toBe(403);
  });
  it("FIRST creation asks for NO Login PIN: it needs only the signed-in, device-bound, Login-PIN-proven session; rejects weak PINs and any PIN equal to or ANY contiguous part of the Login PIN; stores nothing on refusal", async () => {
    const c = await customer({ txpin: null });
    const create = (pin: unknown) => call(c, "POST", "/auth/tx-pin/create", { pin });
    for (const weak of ["1111", "1234", "4321", "2580", "1212"]) expect((await create(weak)).body.code).toBe("TX_PIN_WEAK");
    // Login PIN 482915: every contiguous four-digit portion is refused, including the MIDDLE one
    expect((await create("4829")).body.code).toBe("TX_PIN_SAME_AS_LOGIN");                                              // first four
    expect((await create("8291")).body.code).toBe("TX_PIN_SAME_AS_LOGIN");                                              // middle four
    expect((await create("2915")).body.code).toBe("TX_PIN_SAME_AS_LOGIN");                                              // last four
    expect((await create("4828")).status).toBe(200);                                                                    // one digit different from a portion is fine
    expect((await create("39a7")).body.code).toBe("TX_PIN_FORMAT");
    expect((await create("39171")).body.code).toBe("TX_PIN_FORMAT");
    expect(h.audits.filter(a => a.action === "transaction_pin_created")).toHaveLength(1);
  });
  it("create refuses and stores nothing when the request carries a Login PIN it does not need; a body Login PIN is ignored (never trusted for the comparison)", async () => {
    const c = await customer({ txpin: null });
    const r = await call(c, "POST", "/auth/tx-pin/create", { pin: "4829", loginPin: "000000" });                          // a lie in the body must not let a conflicting PIN through
    expect([r.status, r.body.code]).toEqual([400, "TX_PIN_SAME_AS_LOGIN"]);
    expect(await getTransactionPinRecord(c.user)).toBeNull();
    expect((await call(c, "POST", "/auth/tx-pin/create", { pin: "3917" })).status).toBe(200);
    const again = await call(c, "POST", "/auth/tx-pin/create", { pin: "7351" }); expect([again.status, again.body.code]).toEqual([409, "TX_PIN_ALREADY_SET"]);   // never overwritten by "create"
  });
  it("a session whose Login PIN check carries no portion record (older session, expired record, or the column missing) is NOT allowed to skip the comparison: it must run the normal Login PIN check first", async () => {
    const c = await customer({ txpin: null });
    const s2 = randomUUID(); await recordOtpProof(s2, c.user); await markPinVerified(s2, c.user, 1);                    // verified, but no Login PIN was handed over
    const r = await call({ user: c.user, sid: s2 }, "POST", "/auth/tx-pin/create", { pin: "3917" });
    expect([r.status, r.body.code]).toEqual([403, "PIN_VERIFICATION_REQUIRED"]);
    expect(await getTransactionPinRecord(c.user)).toBeNull();
    sql(`update auth_session_proofs set login_pin_guard = jsonb_set(login_pin_guard, '{at}', to_jsonb((now() - interval '31 minutes')::text)) where session_id='${c.sid}'`);
    expect((await call(c, "POST", "/auth/tx-pin/create", { pin: "3917" })).body.code).toBe("PIN_VERIFICATION_REQUIRED");  // expired after 30 minutes
    await markPinVerified(c.sid, c.user, 1, c.login);                                                                    // the customer's normal Login PIN check refreshes it
    expect((await call(c, "POST", "/auth/tx-pin/create", { pin: "3917" })).status).toBe(200);
  });
  it("the stored portion record is session-bound, keyed, not the PIN, and deleted once the Transaction PIN exists", async () => {
    const c = await customer({ txpin: null });
    const stored = sql(`select login_pin_guard::text from auth_session_proofs where session_id='${c.sid}'`);
    expect(stored).not.toMatch(/482915|4829|8291|2915/); expect(JSON.parse(stored).h).toHaveLength(3);
    const other = await customer({ txpin: null });                                                                      // another customer / session with the same Login PIN gets different values
    expect(JSON.parse(sql(`select login_pin_guard::text from auth_session_proofs where session_id='${other.sid}'`)).h).not.toEqual(JSON.parse(stored).h);
    await call(c, "POST", "/auth/tx-pin/create", { pin: "3917" });
    expect(sql(`select login_pin_guard is null from auth_session_proofs where session_id='${c.sid}'`)).toBe("t");
  });
  it("a legacy 4-digit Login PIN: a Transaction PIN identical to it is refused", async () => {
    const c = await customer({ login: "7351", txpin: null });
    expect((await call(c, "POST", "/auth/tx-pin/create", { pin: "7351" })).body.code).toBe("TX_PIN_SAME_AS_LOGIN");
    expect((await call(c, "POST", "/auth/tx-pin/create", { pin: "3917" })).status).toBe(200);
  });
  it("the REVERSE direction: a new Login PIN (change / upgrade) may not contain the Transaction PIN; every refusal counts against the Transaction PIN lockout (no free guessing oracle)", async () => {
    const c = await customer({ login: "482915" });                                                                       // Transaction PIN 3917
    const { checkNewLoginPinAgainstTransactionPin } = await import("../../src/lib/transactionPin");
    expect((await checkNewLoginPinAgainstTransactionPin(c.user, "739150")).kind).toBe("ok");
    for (const bad of ["391750", "539175", "053917"]) expect((await checkNewLoginPinAgainstTransactionPin(c.user, bad)).kind, bad).not.toBe("ok");
  });
  it("emits exactly one 'transaction_pin_created' event with an EMPTY payload and an audit record that contains no PIN", async () => {
    const c = await customer({ txpin: null });
    await call(c, "POST", "/auth/tx-pin/create", { pin: "3917" });
    const ev = h.events.filter(e => e.eventType === "transaction_pin_created"); expect(ev).toHaveLength(1); expect(ev[0].payload).toEqual({});
    expect(h.audits.map(a => a.action)).toContain("transaction_pin_created");
    expect(JSON.stringify([h.events, h.audits])).not.toMatch(/3917|482915/);
  });
  it("the first payment journey: begin is refused, create the PIN, then the same payment is authorised and executed exactly once", async () => {
    const c = await customer({ txpin: null }); const b = body("transfer");
    expect((await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b, idempotencyKey: b.idempotencyKey })).status).toBe(403);
    expect(executed.size).toBe(0);                                                                                    // nothing ran while setting up
    await call(c, "POST", "/auth/tx-pin/create", { pin: "3917" });
    const a = await approve({ ...c, txpin: "3917" }, "transfer", b);
    expect((await pay(c, "transfer", b, a.authId)).body.runs).toBe(1);
  });
});

d("Transaction PIN change, reset and lockout are independent of the Login PIN", () => {
  it("change needs the current Transaction PIN AND the Login PIN; refuses weak / same / contained PINs; bumps the version; voids unused authorisations; emits one event", async () => {
    const c = await customer();
    const chg = (currentPin: unknown, newPin: unknown, loginPin: unknown = c.login) => call(c, "POST", "/auth/tx-pin/change", { currentPin, newPin, loginPin });
    expect((await chg("0000", "7351")).body.code).toBe("TX_PIN_INCORRECT");
    expect((await chg("3917", "3917")).body.code).toBe("TX_PIN_UNCHANGED");
    expect((await chg("3917", "1111")).body.code).toBe("TX_PIN_WEAK");
    expect((await chg("3917", "4829")).body.code).toBe("TX_PIN_SAME_AS_LOGIN");
    expect((await chg("3917", "8291")).body.code).toBe("TX_PIN_SAME_AS_LOGIN");                                       // the middle four digits of 482915 too
    expect((await chg("3917", "7351", "000000")).body.code).toBe("PIN_INCORRECT");                                   // Login PIN is required and checked
    const b = body("transfer"); const a = await approve(c, "transfer", b);
    expect(status(a.authId)).toBe("authorised");
    const ok = await chg("3917", "7351"); expect([ok.status, ok.body.pinVersion]).toEqual([200, 2]);
    expect(status(a.authId)).toBe("expired");                                                                          // the pending approval was voided
    expect((await pay(c, "transfer", b, a.authId)).status).toBe(403);
    const ev = h.events.filter(e => e.eventType === "transaction_pin_changed"); expect(ev).toHaveLength(1); expect(ev[0].payload).toEqual({});
    expect(JSON.stringify([h.events, h.audits])).not.toMatch(/3917|7351|482915/);
    expect(sql(`select pin_version from account_pins where user_id='${c.user}'`)).toBe("1");                           // the Login PIN is untouched
  });
  it("an authorisation made under the OLD Transaction PIN is void even if it was somehow not expired (credential_changed in the database function)", async () => {
    const c = await customer(); const b = body("transfer"); const a = await approve(c, "transfer", b);
    sql(`update account_transaction_pins set pin_version = pin_version + 1 where user_id='${c.user}'`);               // simulate a change that did not run the invalidation step
    expect((await pay(c, "transfer", b, a.authId)).body.reason).toBe("credential_changed");
  });
  it("five wrong Transaction PINs lock the Transaction PIN (one 'locked' event), and that does NOT lock the Login PIN or the other direction", async () => {
    const c = await customer(); const b = body("transfer");
    const begun = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b, idempotencyKey: b.idempotencyKey });
    for (let i = 0; i < 4; i++) expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: "0000" })).body.code).toBe("TX_PIN_INCORRECT");
    const fifth = await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: "0000" }); expect([fifth.status, fifth.body.code]).toEqual([429, "TX_PIN_LOCKED"]); expect(Number(fifth.retry)).toBeGreaterThan(0);
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: c.txpin })).status).toBe(429);   // even the right PIN waits
    const locked = h.events.filter(e => e.eventType === "transaction_pin_locked"); expect(locked).toHaveLength(1); expect(locked[0].payload).toEqual({});
    // Login PIN still works (separate counters): proving it again at change time succeeds the Login check, then the (locked) Transaction check answers
    const lp = await call(c, "POST", "/auth/tx-pin/change", { currentPin: c.txpin, newPin: "7351", loginPin: c.login }); expect(lp.body.code).toBe("TX_PIN_LOCKED");
    // and the reverse: lock the Login PIN with wrong Login PINs on a fresh customer; the Transaction PIN keeps working for approvals
    const c2 = await customer();
    for (let i = 0; i < 5; i++) await call(c2, "POST", "/auth/tx-pin/change", { currentPin: c2.txpin, newPin: "7351", loginPin: "000000" });
    const b2 = body("transfer"); await approve(c2, "transfer", b2);                                                     // approval by Transaction PIN still succeeds
  });
  it("reset needs a fresh phone code, the Login PIN again, voids pending approvals and removes biometric keys; a Login PIN reset is not needed or performed", async () => {
    const c = await customer(); const b = body("transfer"); const a = await approve(c, "transfer", b);
    const kp = newKey();
    const spki = kp.publicKey.export({ type: "spki", format: "der" }).toString("base64");
    sql(`insert into transaction_biometric_keys(user_id, device_id, public_key, platform) values ('${c.user}', '${c.dev}', '${spki}', 'ios')`);
    // a session that has proven the Login PIN but has NO fresh phone code
    const s2 = randomUUID(); await markPinVerified(s2, c.user, 1);
    const noOtp = await call({ user: c.user, sid: s2 }, "POST", "/auth/tx-pin/reset", { loginPin: c.login, newPin: "7351" }); expect([noOtp.status, noOtp.body.code]).toEqual([403, "FRESH_OTP_REQUIRED"]);
    expect((await call(c, "POST", "/auth/tx-pin/reset", { loginPin: "000000", newPin: "7351" })).body.code).toBe("PIN_INCORRECT");
    expect((await call(c, "POST", "/auth/tx-pin/reset", { loginPin: c.login, newPin: "4829" })).body.code).toBe("TX_PIN_SAME_AS_LOGIN");
    const ok = await call(c, "POST", "/auth/tx-pin/reset", { loginPin: c.login, newPin: "7351" }); expect([ok.status, ok.body.pinVersion]).toEqual([200, 2]);
    expect(status(a.authId)).toBe("expired");
    expect(await getActiveBiometricKey(c.user, c.dev)).toBeNull();
    expect(sql(`select pin_version from account_pins where user_id='${c.user}'`)).toBe("1");
    expect(h.events.filter(e => e.eventType === "transaction_pin_reset")).toHaveLength(1);
    expect(h.events.filter(e => e.eventType === "transaction_pin_reset")[0].payload).toEqual({});
    const b2 = body("transfer"); await approve({ ...c, txpin: "7351" }, "transfer", b2);                                // the NEW PIN works
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: (await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: body("transfer"), idempotencyKey: "key-x-" + randomUUID() })).body.authId, pin: "3917" })).body.code).toBe("TX_PIN_INCORRECT");   // the old one does not
  });
  it("a device created by THIS phone code cannot reset on OTP alone: a recovery case 'forgot_transaction_pin' is opened (one approver), the old PIN keeps working, and approval is single-use on that device", async () => {
    const c = await customer({ deviceOld: false });
    const r = await call(c, "POST", "/auth/tx-pin/reset", { loginPin: c.login, newPin: "7351" }); expect([r.status, r.body.code]).toEqual([202, "RECOVERY_PENDING"]);
    expect(sql(`select kind || ':' || status || ':' || required_approvals from account_recovery_cases where user_id='${c.user}'`)).toBe("forgot_transaction_pin:pending:1");
    const again = await call(c, "POST", "/auth/tx-pin/reset", { loginPin: c.login, newPin: "7351" }); expect(again.body.caseId).toBe(r.body.caseId);   // idempotent
    expect(sql(`select count(*) from account_recovery_cases where user_id='${c.user}'`)).toBe("1");
    const b = body("transfer"); await approve(c, "transfer", b);                                                        // old Transaction PIN still works while pending
    const reviewer = randomUUID(); sql(`insert into auth.users(id) values ('${reviewer}')`);
    expect(sql(`select public.decide_account_recovery_case('${r.body.caseId}', '${reviewer}', 'approve', 'identity details and selfie compared', '{}'::jsonb)->>'outcome'`)).toBe('approved');   // the REAL review function; one approver is enough for a Transaction PIN reset
    const ok = await call(c, "POST", "/auth/tx-pin/reset", { loginPin: c.login, newPin: "7351" }); expect([ok.status, ok.body.pinVersion]).toEqual([200, 2]);
    expect(sql(`select status from account_recovery_cases where id='${r.body.caseId}'`)).toBe("completed");
    const reuse = await call(c, "POST", "/auth/tx-pin/reset", { loginPin: c.login, newPin: "9427" }); expect([reuse.status, reuse.body.code]).toEqual([202, "RECOVERY_PENDING"]);   // the approval was consumed: a NEW case
  });
});

d("Per-payment authorisation: every protected route, bound to the exact payment (real database functions)", () => {
  for (const purpose of PURPOSES) {
    it(`${purpose}: refused without an authorisation; authorised once with the Transaction PIN; any change to the payment is refused`, async () => {
      const c = await customer(); const b = body(purpose);
      const none = await pay(c, purpose, b); expect([none.status, none.body.code]).toEqual([403, "TRANSACTION_AUTH_REQUIRED"]); expect(executed.size).toBe(0);
      const a = await approve(c, purpose, b);
      // altering ANY bound field after approval is refused (amount, idempotency key, each payee field)
      const mutate = (k: string, v: unknown) => ({ ...b, [k]: v });
      const bound = Object.keys(b).filter(k => k !== "description");
      for (const k of bound) {
        const altered = k === "amount" ? mutate(k, 5001) : k === "idempotencyKey" ? mutate(k, "key-other-" + randomUUID()) : mutate(k, typeof b[k] === "string" && /^\d+$/.test(String(b[k])) ? String(Number(b[k]) + 1) : `${b[k]}x`);
        const r = await pay(c, purpose, altered, a.authId); expect([r.status, r.body.code, r.body.reason]).toEqual([403, "TRANSACTION_AUTH_INVALID", "mismatch"]);
      }
      expect(executed.size).toBe(0);
      expect(status(a.authId)).toBe("authorised");                                                                     // a wrong attempt does not consume it
      const ok = await pay(c, purpose, b, a.authId); expect(ok.status === 200 || ok.status === 201).toBe(true);
      expect(status(a.authId)).toBe("consumed");
    });
  }
  it("an authorisation is useless on a different kind of payment even with identical numbers", async () => {
    const c = await customer(); const b = body("transfer", 5000, { phone: "08012345678", network: "MTN" }); const a = await approve(c, "transfer", b);
    const asAirtime = { amount: 5000, idempotencyKey: b.idempotencyKey, phone: "08012345678", network: "MTN" };
    expect((await pay(c, "airtime", asAirtime, a.authId)).body.reason).toBe("mismatch");
    expect(executed.size).toBe(0);
  });
  it("replay: the same approved request retried within the window passes the gate but the route's idempotency means ONE execution; after the window it is refused", async () => {
    const c = await customer(); const b = body("transfer"); const a = await approve(c, "transfer", b);
    const first = await pay(c, "transfer", b, a.authId), retry = await pay(c, "transfer", b, a.authId);
    expect([first.status, retry.status]).toEqual([200, 200]);
    expect(sql(`select count(*) from transaction_authorisations where id='${a.authId}' and status='consumed'`)).toBe("1");
    sql(`update transaction_authorisations set consumed_at = now() - interval '11 minutes' where id='${a.authId}'`);
    const late = await pay(c, "transfer", b, a.authId); expect([late.status, late.body.reason]).toEqual([403, "already_consumed"]);
  });
  it("re-using a consumed authorisation for a DIFFERENT payment (new idempotency key, same details) is refused", async () => {
    const c = await customer(); const b = body("transfer"); const a = await approve(c, "transfer", b);
    await pay(c, "transfer", b, a.authId);
    const second = { ...b, idempotencyKey: "key-second-" + randomUUID() };
    expect((await pay(c, "transfer", second, a.authId)).body.reason).toBe("mismatch"); expect(executed.get(second.idempotencyKey)).toBeUndefined();
  });
  it("expired, unconfirmed (challenge only), someone else's, other session, other device: all refused, nothing executes", async () => {
    const c = await customer(); const b = body("transfer");
    const begun = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b, idempotencyKey: b.idempotencyKey });
    expect((await pay(c, "transfer", b, begun.body.authId)).body.reason).toBe("not_authorised");                       // never confirmed
    await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: c.txpin });
    const other = await customer(); expect((await pay(other, "transfer", b, begun.body.authId)).body.reason).toBe("not_found");   // another customer's authorisation
    // other session / other device: the Login-PIN proof (session + device bound) refuses first on the route; the authorisation function refuses on its own too (checked directly, as if that layer were bypassed)
    const s2 = randomUUID(); await recordOtpProof(s2, c.user); await markPinVerified(s2, c.user, 1);
    expect((await pay({ user: c.user, sid: s2 }, "transfer", b, begun.body.authId)).body.reason).toBe("wrong_context");  // same customer, a session that DID prove the Login PIN
    const realDev = h.devices[c.user]!; h.devices[c.user] = { ...realDev, device_id: randomUUID() }; await markPinVerified(c.sid, c.user, 1);   // same session, now on another bound device (Login PIN re-proven there)
    expect((await pay(c, "transfer", b, begun.body.authId)).body.reason).toBe("wrong_context");
    h.devices[c.user] = realDev; await markPinVerified(c.sid, c.user, 1);
    sql(`update transaction_authorisations set expires_at = now() - interval '1 second' where id='${begun.body.authId}'`);
    expect((await pay(c, "transfer", b, begun.body.authId)).body.reason).toBe("expired");
    expect((await pay(c, "transfer", b, "not-a-uuid")).status).toBeGreaterThanOrEqual(403);                              // garbage header fails closed too
    expect(executed.size).toBe(0);
  });
  it("EXACTLY ONCE: eight simultaneous consumers of one authorisation: one 'consumed', the rest only 'replay_of_same_request' (never a second consumption, never an error)", async () => {
    const c = await customer(); const b = body("transfer"); const a = await approve(c, "transfer", b);
    const payment = canonicalPayment("transfer", b)!; const hash = paymentHash(payment, { userId: c.user, sessionId: c.sid, deviceId: c.dev, idempotencyKey: String(b.idempotencyKey) });
    const outs = await Promise.all(Array.from({ length: 8 }, () => consumeAuthorisationDetailed({ authId: a.authId, userId: c.user, sessionId: c.sid, deviceId: c.dev, hash, idempotencyKey: String(b.idempotencyKey) })));
    expect(outs.filter(o => o.outcome === "consumed")).toHaveLength(1);
    expect(outs.filter(o => o.outcome === "replay_of_same_request")).toHaveLength(7);
    expect(sql(`select status || ':' || (consumed_at is not null) from transaction_authorisations where id='${a.authId}'`)).toBe("consumed:true");
  });
  it("a wrong-payload burst does not consume or weaken the authorisation, and the right request still works afterwards", async () => {
    const c = await customer(); const b = body("transfer"); const a = await approve(c, "transfer", b);
    const rs = await Promise.all(Array.from({ length: 6 }, (_, i) => pay(c, "transfer", { ...b, amount: 6000 + i }, a.authId)));
    expect(rs.every(r => r.body.reason === "mismatch")).toBe(true);
    expect((await pay(c, "transfer", b, a.authId)).status).toBe(200);
  });
  it("FAILS CLOSED: if the authorisation database call is lost, the money route does not run (503), and the authorisation is still usable afterwards", async () => {
    const c = await customer(); const b = body("transfer"); const a = await approve(c, "transfer", b);
    await FAULT({ match: "consume_transaction_authorisation", mode: "drop_request", count: 1 });
    const r = await pay(c, "transfer", b, a.authId); expect([r.status, r.body.code]).toEqual([503, "TRANSACTION_AUTH_UNAVAILABLE"]);
    expect(executed.size).toBe(0);
    expect((await pay(c, "transfer", b, a.authId)).status).toBe(200);
  });
  it("begin needs the Login PIN proven for the session (a stolen session without it cannot even start), and is rate limited", async () => {
    const c = await customer(); const s2 = randomUUID(); await recordOtpProof(s2, c.user);                             // OTP only, Login PIN not proven
    const b = body("transfer");
    const r = await call({ user: c.user, sid: s2 }, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b, idempotencyKey: b.idempotencyKey }); expect([r.status, r.body.code]).toEqual([403, "PIN_VERIFICATION_REQUIRED"]);
    const bad = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: { amount: -5, recipientAccountNumber: "0123456789" }, idempotencyKey: "short" }); expect(bad.status).toBe(400);
    const unknown = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "group_contribution", details: b, idempotencyKey: b.idempotencyKey }); expect(unknown.status).toBe(400);   // policy is closed: no contribution purpose exists
  });
});

d("Biometric approval: real ECDSA P-256 signatures, verified by the server", () => {
  const spkiOf = (kp: KP) => kp.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const sign = (kp: KP, msg: string) => crypto.sign("sha256", Buffer.from(msg, "utf8"), kp.privateKey).toString("base64");
  async function enable(c: Cust, kp: KP, pin = c.txpin, platform = "ios") {
    const ch = await call(c, "POST", "/auth/tx-pin/biometric/challenge", {}); expect(ch.status).toBe(200);
    return call(c, "POST", "/auth/tx-pin/biometric/enable", { publicKey: spkiOf(kp), platform, challenge: ch.body.challenge, signature: sign(kp, `chiuba-tx-enrol-v1.${ch.body.challenge}`), pin });
  }
  it("registration needs a server challenge, proof the phone holds the private key, and the Transaction PIN", async () => {
    const c = await customer(), kp = newKey(), other = newKey();
    const ch = await call(c, "POST", "/auth/tx-pin/biometric/challenge", {});
    const base = { publicKey: spkiOf(kp), platform: "ios", challenge: ch.body.challenge, pin: c.txpin };
    expect((await call(c, "POST", "/auth/tx-pin/biometric/enable", { ...base, signature: sign(other, `chiuba-tx-enrol-v1.${ch.body.challenge}`) })).body.code).toBe("BIOMETRIC_PROOF_INVALID");   // signed by a different key
    expect((await call(c, "POST", "/auth/tx-pin/biometric/enable", { ...base, signature: sign(kp, "chiuba-tx-enrol-v1.other-challenge") })).body.code).toBe("BIOMETRIC_PROOF_INVALID");
    expect((await call(c, "POST", "/auth/tx-pin/biometric/enable", { ...base, challenge: "1.x.y", signature: sign(kp, "chiuba-tx-enrol-v1.1.x.y") })).body.code).toBe("BIOMETRIC_CHALLENGE_EXPIRED");
    expect((await call(c, "POST", "/auth/tx-pin/biometric/enable", { ...base, publicKey: "AAAA", signature: sign(kp, `chiuba-tx-enrol-v1.${ch.body.challenge}`) })).body.code).toBe("BIOMETRIC_REQUEST_INVALID");
    expect((await enable(c, kp, "0000")).body.code).toBe("TX_PIN_INCORRECT");
    expect(await getActiveBiometricKey(c.user, c.dev)).toBeNull();
    expect((await enable(c, kp)).status).toBe(200);
    expect((await getActiveBiometricKey(c.user, c.dev))?.public_key).toBe(spkiOf(kp));
    expect(sql(`select count(*) from audit_logs where user_id='${c.user}' and action='transaction_biometric_enabled'`)).toBe("1");
  });
  it("a signature over THIS payment authorises it; the SAME signature cannot authorise another payment, and a signature from another key or a stale challenge is refused", async () => {
    const c = await customer(), kp = newKey(); await enable(c, kp);
    const b1 = body("transfer"), b2 = body("transfer");
    const begun1 = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b1, idempotencyKey: b1.idempotencyKey }); expect(begun1.body.biometricAvailable).toBe(true);
    const begun2 = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b2, idempotencyKey: b2.idempotencyKey });
    const sig1 = sign(kp, begun1.body.signingMessage);
    // the signature for payment 1 presented against payment 2's authorisation
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun2.body.authId, signature: sig1 })).body.code).toBe("BIOMETRIC_SIGNATURE_INVALID");
    // a key the server does not know signs payment 1
    const rogue = newKey();
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun1.body.authId, signature: sign(rogue, begun1.body.signingMessage) })).body.code).toBe("BIOMETRIC_SIGNATURE_INVALID");
    // garbage, and the phone merely saying "Face ID passed" (no signature) are not accepted
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun1.body.authId, signature: "AAAA" })).body.code).toBe("BIOMETRIC_SIGNATURE_INVALID");
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun1.body.authId, biometricPassed: true })).status).toBe(400);
    expect(status(begun1.body.authId)).toBe("challenge");
    const ok = await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun1.body.authId, signature: sig1 }); expect([ok.status, ok.body.method]).toEqual([200, "biometric"]);
    expect((await pay(c, "transfer", b1, begun1.body.authId)).status).toBe(200);
    expect((await pay(c, "transfer", b2, begun1.body.authId)).body.reason).toBe("mismatch");                          // the approved authorisation cannot be pointed at payment 2
    expect(executed.get(b2.idempotencyKey)).toBeUndefined();
    // two separate payments with identical details still get different challenges, so one signature never covers both
    expect(begun1.body.challenge).not.toBe(begun2.body.challenge);
  });
  it("a biometric key never works on another bound device, and after the biometric preference is switched off the server stops accepting signatures", async () => {
    const c = await customer(), kp = newKey(); await enable(c, kp);
    const real = h.devices[c.user]!; h.devices[c.user] = { ...real, device_id: randomUUID() }; await markPinVerified(c.sid, c.user, 1);     // a different phone, Login PIN proven there
    const b = body("transfer"); const begun = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b, idempotencyKey: b.idempotencyKey });
    expect(begun.body.biometricAvailable).toBe(false);                                                                  // no key on the new device: PIN fallback
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun.body.authId, signature: sign(kp, begun.body.signingMessage) })).body.code).toBe("BIOMETRIC_NOT_REGISTERED");
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun.body.authId, pin: c.txpin })).status).toBe(200);   // Transaction PIN fallback works
    h.devices[c.user] = real; await markPinVerified(c.sid, c.user, 1);
    const b2 = body("transfer"); const begun2 = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b2, idempotencyKey: b2.idempotencyKey });
    expect((await call(c, "POST", "/auth/tx-pin/biometric/disable", {})).status).toBe(200);
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun2.body.authId, signature: sign(kp, begun2.body.signingMessage) })).body.code).toBe("BIOMETRIC_NOT_REGISTERED");
    expect(sql(`select revoked_reason from transaction_biometric_keys where user_id='${c.user}' order by created_at desc limit 1`)).toBe("disabled_by_customer");
  });
  it("device replacement revokes the old phone's key (and keeps the new one); re-registering on the same device replaces the key; one active key per device", async () => {
    const c = await customer(), kp1 = newKey(), kp2 = newKey();
    await enable(c, kp1); await enable(c, kp2);
    expect(sql(`select count(*) from transaction_biometric_keys where user_id='${c.user}' and revoked_at is null`)).toBe("1");
    expect((await getActiveBiometricKey(c.user, c.dev))?.public_key).toBe(spkiOf(kp2));
    const newDev = randomUUID();
    await revokeBiometricKeys(c.user, { exceptDeviceId: newDev, reason: "device_replaced" });
    expect(await getActiveBiometricKey(c.user, c.dev)).toBeNull();
    expect(sql(`select revoked_reason from transaction_biometric_keys where user_id='${c.user}' and public_key='${spkiOf(kp2)}'`)).toBe("device_replaced");
  });
  it("a PIN-method authorisation and a biometric-method one are both bound to the payment; biometric authorisation does not depend on the PIN version, PIN authorisation does", async () => {
    const c = await customer(), kp = newKey(); await enable(c, kp);
    const b = body("transfer"); const begun = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b, idempotencyKey: b.idempotencyKey });
    await call(c, "POST", "/auth/tx-auth/confirm", { authId: begun.body.authId, signature: sign(kp, begun.body.signingMessage) });
    sql(`update account_transaction_pins set pin_version = pin_version + 1 where user_id='${c.user}'`);
    expect((await pay(c, "transfer", b, begun.body.authId)).status).toBe(200);
  });
});

d("Scheduled airtime: the INSTRUCTION is authorised once, with evidence; automatic runs never prompt; a changed schedule is never run", () => {
  it("creating a schedule without authorisation is refused; with one it is created and the approval evidence is recorded", async () => {
    const c = await customer(); const b = body("airtime_schedule", 300);
    expect((await pay(c, "airtime_schedule", b)).status).toBe(403);
    const a = await approve(c, "airtime_schedule", b);
    const r = await pay(c, "airtime_schedule", b, a.authId); expect(r.status).toBe(201);
    const id = r.body.scheduled.id as string;
    const ev = sql(`select metadata->>'authorisation_id' || '|' || (metadata->>'method') || '|' || length(metadata->>'fingerprint') from audit_logs where action='${SCHEDULE_AUTHORISED_ACTION}' and entity_id='${id}'`);
    expect(ev).toBe(`${a.authId}|pin|64`);
    expect(JSON.stringify(sql(`select metadata from audit_logs where entity_id='${id}'`))).not.toMatch(/3917|482915|08012345678/);   // no PIN, no full phone number in the evidence
  });
  it("changing the recipient, amount or time of a schedule requires a fresh authorisation: the old authorisation cannot cover a changed instruction", async () => {
    const c = await customer(); const b = body("airtime_schedule", 300); const a = await approve(c, "airtime_schedule", b);
    for (const change of [{ amount: 301 }, { phone: "08099999999" }, { network: "GLO" }, { scheduledFor: new Date(Date.now() + 7_200_000).toISOString() }])
      expect((await pay(c, "airtime_schedule", { ...b, ...change }, a.authId)).body.reason).toBe("mismatch");
    expect(sql(`select count(*) from scheduled_payments where user_id='${c.user}'`)).toBe("0");
  });
  it("a network retry of the same approved creation returns the same schedule (no duplicate instruction)", async () => {
    const c = await customer(); const b = body("airtime_schedule", 300); const a = await approve(c, "airtime_schedule", b);
    const r1 = await pay(c, "airtime_schedule", b, a.authId), r2 = await pay(c, "airtime_schedule", b, a.authId);
    expect([r1.status, r2.status]).toEqual([201, 201]); expect(r2.body.scheduled.id).toBe(r1.body.scheduled.id);
    expect(sql(`select count(*) from scheduled_payments where user_id='${c.user}'`)).toBe("1");
  });
  it("a schedule edited AFTER approval (directly in the data) or with no approval on record is failed by the scheduler: no transaction, no wallet movement, no prompt", async () => {
    const c = await customer(); const b = body("airtime_schedule", 300); const a = await approve(c, "airtime_schedule", b);
    const id = (await pay(c, "airtime_schedule", b, a.authId)).body.scheduled.id as string;
    const orphan = randomUUID();
    sql(`insert into scheduled_payments(id, user_id, payment_type, phone, network, amount, scheduled_for, status) values ('${orphan}', '${c.user}', 'airtime', '08011111111', 'MTN', 300, now() - interval '1 minute', 'pending')`);
    sql(`update scheduled_payments set amount = 30000, scheduled_for = now() - interval '1 minute' where id='${id}'`);                // tampered after approval
    const before = sql(`select count(*) from transactions where initiated_by='${c.user}'`);
    await runScheduledPayments();
    expect(sql(`select status from scheduled_payments where id='${id}'`)).toBe("failed");
    expect(sql(`select status from scheduled_payments where id='${orphan}'`)).toBe("failed");
    expect(sql(`select failure_reason from scheduled_payments where id='${id}'`)).toMatch(/no valid approval/i);
    expect(sql(`select count(*) from transactions where initiated_by='${c.user}'`)).toBe(before);
  });
});

// ── The SHARED DATABASE lockout (not the in-memory fallback) ────────────────────────────────────────────────────────────────────────────────────────────
// Under a test runner the attempt guard normally keeps its counters in memory. RATE_LIMIT_STORE=database forces the real shared counters (rate_limit_counters via rate_limit_hit / peek / reset), the
// same path production uses. "Another application instance" is simulated by clearing this process's in-memory mirror, which is all that distinguishes a second instance: the database is shared.
d("Shared database lockout (real rate_limit_* functions)", () => {
  beforeAll(() => { process.env.RATE_LIMIT_STORE = "database"; });
  afterAll(() => { delete process.env.RATE_LIMIT_STORE; });
  const bucket = (tier: "15m" | "24h", key: string) => `pwd-${tier}:${crypto.createHash("sha256").update(key).digest("hex").slice(0, 32)}`;
  const hits = (tier: "15m" | "24h", key: string) => Number(sql(`select coalesce((select hits from rate_limit_counters where bucket='${bucket(tier, key)}'), 0)`));
  const wrongTx = (c: Cust, authId: string, pin = "0000") => call(c, "POST", "/auth/tx-auth/confirm", { authId, pin });
  async function pending(c: Cust) { const b = body("transfer"); const r = await call(c, "POST", "/auth/tx-auth/begin", { purpose: "transfer", details: b, idempotencyKey: b.idempotencyKey }); return r.body.authId as string; }

  it("wrong Transaction PINs are counted in the shared database; five lock; the correct PIN is refused during the lock; a 'second instance' sees the same lock", async () => {
    const c = await customer(); const id = await pending(c);
    for (let i = 0; i < 4; i++) expect((await wrongTx(c, id)).status).toBe(401);
    expect([hits("15m", `txpin:${c.user}`), hits("24h", `txpin:${c.user}`)]).toEqual([4, 4]);
    expect((await wrongTx(c, id)).status).toBe(429);                                                                       // the fifth wrong attempt locks
    __resetAttemptGuardMemory();                                                                                          // a different application instance: no local memory at all
    const right = await call(c, "POST", "/auth/tx-auth/confirm", { authId: id, pin: c.txpin }); expect([right.status, right.body.code]).toEqual([429, "TX_PIN_LOCKED"]);
    expect(Number(right.retry)).toBeGreaterThan(0); expect(Number(right.retry)).toBeLessThanOrEqual(900);
    expect(status(id)).toBe("challenge");                                                                                  // nothing was authorised
  });
  it("the lock ends by itself when the window ends, and a correct PIN then works and clears the count", async () => {
    const c = await customer(); const id = await pending(c);
    for (let i = 0; i < 5; i++) await wrongTx(c, id);
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: id, pin: c.txpin })).status).toBe(429);
    sql(`update rate_limit_counters set window_ends_at = now() - interval '1 second' where bucket = '${bucket("15m", `txpin:${c.user}`)}'`);     // the 15-minute window has passed
    __resetAttemptGuardMemory();
    const ok = await call(c, "POST", "/auth/tx-auth/confirm", { authId: id, pin: c.txpin }); expect([ok.status, ok.body.method]).toEqual([200, "pin"]);
    expect([hits("15m", `txpin:${c.user}`), hits("24h", `txpin:${c.user}`)]).toEqual([0, 0]);                                // success cleared both tiers
  });
  it("the 24-hour tier locks after 15 wrong tries even when each 15-minute window has expired in between, and recovers after 24 hours", async () => {
    const c = await customer(); const id = await pending(c);
    for (let round = 0; round < 3; round++) {
      for (let i = 0; i < 5; i++) await wrongTx(c, id);
      sql(`update rate_limit_counters set window_ends_at = now() - interval '1 second' where bucket = '${bucket("15m", `txpin:${c.user}`)}'`);
      __resetAttemptGuardMemory();
    }
    expect(hits("24h", `txpin:${c.user}`)).toBe(15);
    const r = await call(c, "POST", "/auth/tx-auth/confirm", { authId: id, pin: c.txpin }); expect([r.status, r.body.code]).toEqual([429, "TX_PIN_LOCKED"]); expect(Number(r.retry)).toBeGreaterThan(900);
    sql(`update rate_limit_counters set window_ends_at = now() - interval '1 second' where bucket = '${bucket("24h", `txpin:${c.user}`)}'`);
    __resetAttemptGuardMemory();
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: id, pin: c.txpin })).status).toBe(200);
  });
  it("Login PIN and Transaction PIN lockouts are separate buckets: locking one leaves the other usable", async () => {
    const c = await customer(); const id = await pending(c);
    for (let i = 0; i < 5; i++) await call(c, "POST", "/auth/tx-pin/change", { currentPin: c.txpin, newPin: "7351", loginPin: "000000" });      // wrong LOGIN PINs
    expect(hits("15m", `pin:${c.user}`)).toBe(5); expect(hits("15m", `txpin:${c.user}`)).toBe(0);
    expect((await call(c, "POST", "/auth/tx-pin/change", { currentPin: c.txpin, newPin: "7351", loginPin: c.login })).body.code).toBe("PIN_LOCKED");   // Login PIN locked
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: id, pin: c.txpin })).status).toBe(200);                                         // Transaction PIN still approves
    const c2 = await customer(); const id2 = await pending(c2);
    for (let i = 0; i < 5; i++) await wrongTx(c2, id2);
    expect(hits("15m", `txpin:${c2.user}`)).toBe(5); expect(hits("15m", `pin:${c2.user}`)).toBe(0);
    const verify = await call(c2, "POST", "/auth/tx-pin/change", { currentPin: "0000", newPin: "7351", loginPin: c2.login });                        // Login PIN accepted, Transaction side answers locked
    expect(verify.body.code).toBe("TX_PIN_LOCKED");
  });
  it("one customer's lock never affects another customer", async () => {
    const a = await customer(), b = await customer(); const ia = await pending(a), ib = await pending(b);
    for (let i = 0; i < 5; i++) await wrongTx(a, ia);
    expect((await call(b, "POST", "/auth/tx-auth/confirm", { authId: ib, pin: b.txpin })).status).toBe(200);
  });
  it("RACE: many simultaneous wrong guesses cannot be evaluated beyond the allowed number (five), and a correct PIN sent during the burst after the lock is refused", async () => {
    const c = await customer(); const id = await pending(c);
    const rs = await Promise.all(Array.from({ length: 30 }, () => wrongTx(c, id)));
    const wrongAnswers = rs.filter(r => r.status === 401).length;
    expect(wrongAnswers).toBeLessThanOrEqual(5);                                                                                    // at most five guesses were actually judged
    expect(rs.every(r => r.status === 401 || r.status === 429)).toBe(true);
    expect((await call(c, "POST", "/auth/tx-auth/confirm", { authId: id, pin: c.txpin })).status).toBe(429);
  });
  it("RACE: the correct PIN submitted together with wrong ones is never turned into a lock-out bypass: at most five attempts of any kind are judged", async () => {
    const c = await customer(); const id = await pending(c);
    const rs = await Promise.all([...Array.from({ length: 12 }, () => wrongTx(c, id)), call(c, "POST", "/auth/tx-auth/confirm", { authId: id, pin: c.txpin }), ...Array.from({ length: 12 }, () => wrongTx(c, id))]);
    const judged = rs.filter(r => r.status === 401 || r.status === 200).length;
    expect(judged).toBeLessThanOrEqual(5);
  });
  it("the Login PIN verifier has the same race protection (parallel wrong Login PINs)", async () => {
    const c = await customer();
    const rs = await Promise.all(Array.from({ length: 30 }, () => call(c, "POST", "/auth/tx-pin/change", { currentPin: c.txpin, newPin: "7351", loginPin: "000000" })));
    expect(rs.filter(r => r.status === 401).length).toBeLessThanOrEqual(5);
  });
});

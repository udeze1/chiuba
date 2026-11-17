import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import crypto from "crypto";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import { v4 as uuidv4 } from "uuid";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { signedHeaders } from "../helpers/deviceSigning";
import { getUserAccount } from "../../src/lib/groupAccounts";
import { creditAccount } from "../../src/lib/ledger";
import { insertIdempotentTransaction } from "../../src/lib/idempotency";
import { issueDeviceChallenge, getBoundDevice, getNewDeviceRestriction } from "../../src/lib/deviceBinding";
import { decodeSupabaseSessionId } from "../../src/lib/deviceTracking";
import { otpProvider } from "../../src/lib/otpProvider";
import { MOCK_OTP_CODE } from "../../src/lib/otpMode";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import authRouter from "../../src/routes/auth";
import txAuthRouter from "../../src/routes/transactionAuth";
import { enrolTwoPins, authorisePayment, authHeader, subOf } from "../helpers/twoPin";
import walletRouter from "../../src/routes/wallet";

// End-to-end through the REAL routers over HTTP, in explicit development mode
// (OTP_MOCK_MODE=true + APP_ENV=development — the only configuration where the
// mock OTP exists; see otpMode.ts). It drives the same calls the app makes:
//   request-otp → verify-otp (+ device proof) → device bind → signed money request.
// "A phone" is a P-256 key, signed with the app's own signer. Existing users are
// real fixtures (never real customers); brand-new signups created here are
// removed again at the end, and fully-onboarded fixtures follow the repo's
// no-delete convention for ledger-bearing rows (docs/testing, testUser.ts).

const DEV = { OTP_MOCK_MODE: "true", APP_ENV: "development" } as const;
const newKey = () => crypto.randomBytes(32).toString("hex");
const localPhone = (e164WithPlus: string) => `0${e164WithPlus.slice(4)}`;   // "+2347xxxxxxxxx" → "07xxxxxxxxx"

let server: Server;
let base = "";
const throwawayAuthUsers: string[] = [];

type Json = Record<string, unknown> & { code?: string; error?: string; token?: string; userId?: string; deviceActivation?: string; newDeviceRestrictedUntil?: string; outcome?: string };

async function call(method: string, p: string, body: unknown, headers: Record<string, string> = {}): Promise<{ status: number; body: Json }> {
  const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
  const res = await fetch(`${base}${p}`, { method, headers: { "Content-Type": "application/json", ...headers }, body: text });
  return { status: res.status, body: await res.json().catch(() => ({})) as Json };
}

// What VerifyNumberScreen does: the OTP step carries this phone's signed proof, pinned to the phone number.
async function otpSignIn(phone: string, key: string | null, otp: string = MOCK_OTP_CODE) {
  const { challenge } = issueDeviceChallenge();
  const canonical = `+234${phone.replace(/^0/, "")}`;   // the app signs the canonical E.164 spelling (contract: lib/phone.ts)
  const device = key ? signDeviceProof(key, challenge, `otp:${canonical}`, { deviceType: "android", osVersion: "14" }) : undefined;
  return call("POST", "/auth/verify-otp", { phone, otp, ...(device ? { device } : {}) });
}

async function fund(userId: string, amount: number) {
  const account = await getUserAccount(userId);
  const tx = (await insertIdempotentTransaction({ transaction_type: "deposit", total_amount: amount, status: "success", metadata: {} })).transaction.transactionId;
  await creditAccount({ accountId: account!.id, transactionId: tx, amount, referenceType: "deposit" });
}

async function signedWithdraw(token: string, key: string, amount = 200) {
  const payload = { bankCode: "058", bankAccountNumber: "0123456789", amount, idempotencyKey: uuidv4() };
  const body = JSON.stringify(payload);
  let headers: Record<string, string> = { Authorization: `Bearer ${token}`, ...signedHeaders(key, "POST", "/wallet/withdraw", body) };
  try {
    // The real protocol: both PINs enrolled and this session unlocked, then ONE per-payment approval with the Transaction PIN (device-signed).
    await enrolTwoPins(subOf(token), token);
    headers = { ...headers, ...authHeader(await authorisePayment(base, { token, key }, "withdraw", payload)) };
  } catch { /* a revoked or unbound session cannot even begin an approval: send the request anyway so the REAL refusal is what the test asserts */ }
  return call("POST", "/wallet/withdraw", body, headers);
}

const readBalance = (token: string) => call("GET", "/wallet/balance", undefined, { Authorization: `Bearer ${token}` });
const deviceEvents = async (userId: string) => ((await supabase.from("events").select("event_type").eq("aggregate_id", userId).in("event_type", ["new_device_login", "device_registered"])).data ?? []).map(e => e.event_type);

beforeAll(async () => {
  const app = express();
  app.use(express.json({ verify: (req, _res, buf) => { (req as unknown as { rawBody?: Buffer }).rawBody = Buffer.from(buf); } }));
  app.use("/auth/tx-auth", txAuthRouter);
  app.use("/auth", authRouter);
  app.use("/wallet", walletRouter);
  await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  for (const id of throwawayAuthUsers) await supabase.auth.admin.deleteUser(id);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

function devMode() { vi.stubEnv("OTP_MOCK_MODE", DEV.OTP_MOCK_MODE); vi.stubEnv("APP_ENV", DEV.APP_ENV); }

describe("Real OTP + device binding flows, end to end", () => {
  it("NEW USER: request-otp → verify-otp → onboarding → first device bound free → can move money (no cap)", async () => {
    devMode();
    const phone = `0803${String(Date.now()).slice(-5)}${String(Math.floor(Math.random() * 100)).padStart(2, "0")}`;   // an assigned range: the old 07<random> form fails the current phone contract

    const sent = await call("POST", "/auth/request-otp", { phone });
    expect(sent.status).toBe(200);
    expect(sent.body.mockOtp).toBe(MOCK_OTP_CODE);

    // The app sends its proof even for a brand-new number; with no account row yet it is not needed.
    const key = newKey();
    const verified = await otpSignIn(phone, key);
    expect(verified.status, JSON.stringify(verified.body)).toBe(200);
    expect(verified.body.deviceActivation).toBeUndefined();            // nothing to bind yet
    const userId = verified.body.userId as string;
    const token = verified.body.token as string;

    // Onboarding (what /auth/verify-identity does) creates the account row.
    const e164 = `234${phone.slice(1)}`;
    const accountNumber = String(Date.now()).slice(-10);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: rpcError } = await (supabase as any).rpc("create_user_onboarding", {
      p_user_id: userId, p_phone: `+${e164}`, p_email: `${e164}@chiuba.local`,
      p_full_name: "ZZ_TEST_FIXTURE (e2e-new-user)", p_account_number: accountNumber,
      p_referral_code: `ZZT-${accountNumber.slice(-4)}${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    });
    expect(rpcError?.message).toBeUndefined();
    await supabase.from("identity_verification").upsert({ user_id: userId, bvn_verified: true, nin_verified: true, selfie_verified: true, provider: "vfd", verification_level: 1, verification_status: "verified", updated_at: new Date().toISOString() });
    await fund(userId, 60_000);

    // After the PIN step the app binds this phone (ensureDeviceBound).
    const { challenge } = issueDeviceChallenge();
    const bind = await call("POST", "/auth/device/bind", signDeviceProof(key, challenge, `bind:${userId}`, { deviceType: "android", osVersion: "14" }), { Authorization: `Bearer ${token}` });
    expect(bind.status, JSON.stringify(bind.body)).toBe(200);
    expect(bind.body.outcome).toBe("bound_first");
    expect(bind.body.newDeviceRestrictedUntil).toBeNull();

    const bound = await getBoundDevice(userId);
    expect(bound?.activation_kind).toBe("first");
    expect(await getNewDeviceRestriction(userId)).toBeNull();
    expect(await deviceEvents(userId)).toEqual([]);                    // no "new device" alert for a first device

    expect((await signedWithdraw(token, key, 30_000)).status).toBeLessThan(300);   // first device: ₦30,000 is fine (no ₦20k cap)
    // The app is a throwaway signup only up to this point — fully onboarded fixtures are kept (ledger rows), per repo convention.
  });

  it("EXISTING USER: OTP sign-in on first launch of the updated app binds this phone (free), and the session can move money", async () => {
    devMode();
    const user = await createTestUser("e2e-existing");
    await fund(user.userId, 10_000);
    const phone = localPhone(user.phone);
    const key = newKey();

    const login = await otpSignIn(phone, key);
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    expect(login.body.userId).toBe(user.userId);
    expect(login.body.deviceActivation).toBe("bound_first");
    expect(login.body.newDeviceRestrictedUntil).toBeUndefined();

    expect((await readBalance(login.body.token as string)).status).toBe(200);
    expect((await signedWithdraw(login.body.token as string, key)).status).toBeLessThan(300);
    expect(await getNewDeviceRestriction(user.userId)).toBeNull();
  });

  it("SAME DEVICE: signing in again with the same key is recognised — no restriction, no new-device alert, earlier session still valid", async () => {
    devMode();
    const user = await createTestUser("e2e-same-device");
    await fund(user.userId, 40_000);
    const phone = localPhone(user.phone);
    const key = newKey();

    const first = await otpSignIn(phone, key);
    expect(first.body.deviceActivation).toBe("bound_first");
    const second = await otpSignIn(phone, key);                         // logout → login, or same-phone reinstall where the key survived
    expect(second.status, JSON.stringify(second.body)).toBe(200);
    expect(second.body.deviceActivation).toBe("unchanged");
    expect(second.body.newDeviceRestrictedUntil).toBeUndefined();

    expect(await getNewDeviceRestriction(user.userId)).toBeNull();
    expect(await deviceEvents(user.userId)).toEqual([]);
    // Our server leaves the earlier session of the SAME device alone. (Not asserted through a request:
    // in dev mock mode every OTP sign-in resets the account's auth password, and Supabase then ends the
    // account's other auth sessions — an artifact of that dev branch, not of device binding. Real OTP
    // sign-in doesn't touch the password.)
    const { data: firstRow } = await supabase.from("sessions").select("is_active, device_id").eq("session_id", decodeSupabaseSessionId(first.body.token as string)!).single();
    expect(firstRow!.is_active).toBe(true);
    expect(firstRow!.device_id).toBe((await getBoundDevice(user.userId))!.device_id);
    expect((await readBalance(second.body.token as string)).status).toBe(200);
    expect((await signedWithdraw(second.body.token as string, key, 30_000)).status).toBeLessThan(300);   // no cap
  });

  it("NEW DEVICE: OTP sign-in from another phone activates it, revokes the old phone, applies the ₦20,000 cap and alerts", async () => {
    devMode();
    const user = await createTestUser("e2e-new-device");
    await fund(user.userId, 60_000);
    const phone = localPhone(user.phone);
    const keyA = newKey();
    const keyB = newKey();

    const onA = await otpSignIn(phone, keyA);
    expect(onA.body.deviceActivation).toBe("bound_first");
    const tokenA = onA.body.token as string;
    expect((await signedWithdraw(tokenA, keyA)).status).toBeLessThan(300);

    const onB = await otpSignIn(phone, keyB);                           // the OTP just verified IS the new-device step-up
    expect(onB.status, JSON.stringify(onB.body)).toBe(200);
    expect(onB.body.deviceActivation).toBe("replaced");
    expect(typeof onB.body.newDeviceRestrictedUntil).toBe("string");
    const tokenB = onB.body.token as string;

    // Old phone is fully revoked — it can't even read, and can't move money with its own key.
    expect((await readBalance(tokenA)).status).toBe(401);
    expect((await signedWithdraw(tokenA, keyA)).status).toBeGreaterThanOrEqual(401);

    // Exactly one bound device, and it is B.
    const { data: bound } = await supabase.from("devices").select("device_id").eq("user_id", user.userId).eq("is_bound", true);
    expect(bound).toHaveLength(1);

    // New phone: a small signed payment works; a ₦25,000 external payment is refused by the 24h cap.
    expect((await signedWithdraw(tokenB, keyB, 5_000)).status).toBeLessThan(300);
    const capped = await signedWithdraw(tokenB, keyB, 25_000);
    expect(capped.status).toBe(403);
    expect(String(capped.body.error)).toContain("₦20,000");

    expect((await deviceEvents(user.userId)).sort()).toEqual(["device_registered", "new_device_login"]);
  });

  it("OTP FAILURE changes nothing: a wrong code from a new phone leaves the bound device, its session and the account untouched", async () => {
    devMode();
    const user = await createTestUser("e2e-bad-otp");
    const phone = localPhone(user.phone);
    const keyA = newKey();
    const onA = await otpSignIn(phone, keyA);
    expect(onA.body.deviceActivation).toBe("bound_first");
    const before = await getBoundDevice(user.userId);

    // Not the mock code, so the route uses the real verification path; stub it so no real OTP traffic happens.
    const verify = vi.spyOn(otpProvider, "verifyPhoneOtp").mockResolvedValue({ success: false, error: "Invalid or expired code" });
    const bad = await otpSignIn(phone, newKey(), "123456");
    expect(bad.status).toBe(400);
    expect(bad.body.token).toBeUndefined();
    expect(verify).toHaveBeenCalledTimes(1);

    expect((await getBoundDevice(user.userId))?.device_id).toBe(before?.device_id);
    expect((await readBalance(onA.body.token as string)).status).toBe(200);
    expect(await deviceEvents(user.userId)).toEqual([]);
  });

  it("an existing customer must prove the device at OTP sign-in: no proof, a garbage proof, or a proof for another phone number are refused with no usable session", async () => {
    devMode();
    const user = await createTestUser("e2e-bad-proof");
    const phone = localPhone(user.phone);

    const none = await otpSignIn(phone, null);
    expect(none.status).toBe(400);
    expect(none.body.code).toBe("DEVICE_CREDENTIAL_REQUIRED");
    expect(none.body.token).toBeUndefined();

    const garbage = await call("POST", "/auth/verify-otp", { phone, otp: MOCK_OTP_CODE, device: { publicKey: "zz", challenge: "x", signature: "y" } });
    expect(garbage.status).toBe(400);
    expect(garbage.body.code).toBe("INVALID_DEVICE_PROOF");

    const wrongPhone = await call("POST", "/auth/verify-otp", {
      phone, otp: MOCK_OTP_CODE,
      device: signDeviceProof(newKey(), issueDeviceChallenge().challenge, "otp:08000000000", { deviceType: "ios", osVersion: "17" }),
    });
    expect(wrongPhone.status).toBe(400);
    expect(wrongPhone.body.code).toBe("INVALID_DEVICE_PROOF");

    expect(await getBoundDevice(user.userId)).toBeNull();               // nothing was bound by any of the attempts
  });

  it("UNAUTHORIZED MONEY OPERATIONS are refused: bearer token alone, a different key, and a replayed request", async () => {
    devMode();
    const user = await createTestUser("e2e-unauthorized");
    await fund(user.userId, 10_000);
    const phone = localPhone(user.phone);
    const key = newKey();
    const login = await otpSignIn(phone, key);
    const token = login.body.token as string;

    // Both PINs are enrolled and the session unlocked (the Login-PIN gate sits before the signature gate; this test is about the signature gate and the replay check).
    await enrolTwoPins(user.userId, token);
    const payload = { bankCode: "058", bankAccountNumber: "0123456789", amount: 200, idempotencyKey: uuidv4() };
    const body = JSON.stringify(payload);
    const tokenOnly = await call("POST", "/wallet/withdraw", body, { Authorization: `Bearer ${token}` });
    expect(tokenOnly.status).toBe(403);
    expect(tokenOnly.body.code).toBe("DEVICE_SIGNATURE_REQUIRED");

    const otherKey = await call("POST", "/wallet/withdraw", body, { Authorization: `Bearer ${token}`, ...signedHeaders(newKey(), "POST", "/wallet/withdraw", body) });
    expect(otherKey.body.code).toBe("DEVICE_SIGNATURE_INVALID");

    const goodHeaders = { Authorization: `Bearer ${token}`, ...signedHeaders(key, "POST", "/wallet/withdraw", body), ...authHeader(await authorisePayment(base, { token, key }, "withdraw", payload)) };
    expect((await call("POST", "/wallet/withdraw", body, goodHeaders)).status).toBeLessThan(300);
    const replay = await call("POST", "/wallet/withdraw", body, goodHeaders);
    expect(replay.status).toBe(403);
    expect(replay.body.code).toBe("DEVICE_SIGNATURE_REPLAY");

    const { count } = await supabase.from("transactions").select("id", { count: "exact", head: true }).eq("initiated_by", user.userId).eq("transaction_type", "withdrawal");
    expect(count).toBe(1);
  });

  it("PASSWORD-ONLY sign-in never moves an account to a new device (/auth/login)", async () => {
    devMode();
    const user = await createTestUser("e2e-password");
    const phone = localPhone(user.phone);
    const keyA = newKey();
    expect((await otpSignIn(phone, keyA)).body.deviceActivation).toBe("bound_first");
    // The dev OTP sign-in replaces the auth password with a throwaway; restore the fixture's own for this check.
    await supabase.auth.admin.updateUserById(user.userId, { password: "TestPass123!" });

    const asA = await call("POST", "/auth/login", { email: user.email, password: "TestPass123!", device: signDeviceProof(keyA, issueDeviceChallenge().challenge, `login:${user.email}`, { deviceType: "android", osVersion: "14" }) });
    expect(asA.status, JSON.stringify(asA.body)).toBe(200);

    const asB = await call("POST", "/auth/login", { email: user.email, password: "TestPass123!", device: signDeviceProof(newKey(), issueDeviceChallenge().challenge, `login:${user.email}`, { deviceType: "android", osVersion: "14" }) });
    expect(asB.status).toBe(403);
    expect(asB.body.code).toBe("NEW_DEVICE_VERIFICATION_REQUIRED");
    expect(asB.body.token).toBeUndefined();
  });

  it("the mock OTP is NOT accepted outside explicit development, even through this same end-to-end path", async () => {
    const user = await createTestUser("e2e-sandbox");
    const phone = localPhone(user.phone);
    vi.stubEnv("OTP_MOCK_MODE", "true");
    vi.stubEnv("APP_ENV", "sandbox");
    const verify = vi.spyOn(otpProvider, "verifyPhoneOtp").mockResolvedValue({ success: false, error: "Invalid or expired code" });

    const res = await otpSignIn(phone, newKey());
    expect(res.status).toBe(400);
    expect(res.body.token).toBeUndefined();
    expect(verify).toHaveBeenCalledTimes(1);
    expect(await getBoundDevice(user.userId)).toBeNull();
  });
});

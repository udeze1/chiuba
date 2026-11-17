import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
import crypto from "crypto";
import express from "express";
import type { Server } from "http";
import type { AddressInfo } from "net";
import type { Request, Response } from "express";
import { v4 as uuidv4 } from "uuid";
import { supabase, createAuthClient } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { authMiddleware } from "../../src/middleware/auth";
import { requireBoundDevice } from "../../src/middleware/requireBoundDevice";
import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";
import { decodeSupabaseSessionId, removeDevice } from "../../src/lib/deviceTracking";
import {
  issueDeviceChallenge, verifyDeviceProof, activateDevice, getBoundDevice, getNewDeviceRestriction,
  bindDeviceOnSessionIssue, deviceFingerprintOf, NEW_DEVICE_OUTFLOW_CAP,
} from "../../src/lib/deviceBinding";
// The REAL client signing code from the app — the server verifier is tested
// against exactly what a phone produces, not a re-implementation.
import { signDeviceProof, publicKeyHexFromPrivate } from "../../../src/lib/deviceProof";
import authRouter from "../../src/routes/auth";
import walletRouter from "../../src/routes/wallet";
import utilitiesRouter from "../../src/routes/utilities";
import groupsRouter from "../../src/routes/groups";

// CBN device binding — real Supabase, no mocking of auth. "A phone" is just a
// P-256 private key, exactly as on the device (src/lib/deviceKey.ts).

const PASSWORD = "TestPass123!";

function newPhoneKey(): string {
  return crypto.randomBytes(32).toString("hex");
}

function proofFor(privateKey: string, context: string) {
  const { challenge } = issueDeviceChallenge();
  return signDeviceProof(privateKey, challenge, context, { deviceType: "ios", osVersion: "17.0" });
}

async function realSession(email: string): Promise<{ accessToken: string; sessionId: string }> {
  const { data, error } = await createAuthClient().auth.signInWithPassword({ email, password: PASSWORD });
  if (error || !data.session) throw new Error(`Test login failed: ${error?.message}`);
  const sessionId = decodeSupabaseSessionId(data.session.access_token);
  if (!sessionId) throw new Error("no session_id in token");
  return { accessToken: data.session.access_token, sessionId };
}

// Verifies the proof like the routes do, then activates.
async function activate(userId: string, phoneKey: string, opts: { allowReplacement: boolean; accessToken?: string }) {
  const proof = proofFor(phoneKey, `test:${userId}`);
  const verification = verifyDeviceProof(proof, `test:${userId}`);
  if (!verification.ok) throw new Error(`proof failed: ${verification.reason}`);
  return activateDevice({ userId, proof, fingerprint: verification.fingerprint, allowReplacement: opts.allowReplacement, accessToken: opts.accessToken ?? null });
}

function fakeReqRes(userId: string, token: string | null) {
  const jsonMock = vi.fn();
  const statusMock = vi.fn(() => ({ json: jsonMock }));
  const req = { userId, headers: { authorization: token ? `Bearer ${token}` : undefined } } as unknown as Request;
  const res = { status: statusMock } as unknown as Response;
  const next = vi.fn();
  return { req, res, next, statusMock, jsonMock };
}

async function insertTx(userId: string, type: string, status: string, amount: number) {
  const { error } = await supabase.from("transactions").insert({
    id: uuidv4(),
    reference: `ZZT-DEV-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    transaction_type: type,
    status,
    total_amount: amount,
    currency: "NGN",
    initiated_by: userId,
  });
  if (error) throw new Error(`insertTx failed: ${error.message}`);
}

async function boundRows(userId: string) {
  const { data } = await supabase.from("devices").select("device_id, device_fingerprint, is_bound, activation_kind, unbound_at, activated_at").eq("user_id", userId).eq("is_bound", true);
  return data ?? [];
}

// Puts a user into "replacement activated just now" state: phone A bound, then phone B replaces it.
async function userWithNewDevice(label: string) {
  const user = await createTestUser(`devbind-${label}`);
  const phoneA = newPhoneKey();
  const phoneB = newPhoneKey();
  await activate(user.userId, phoneA, { allowReplacement: false });
  const sessionB = await realSession(user.email);
  const replaced = await activate(user.userId, phoneB, { allowReplacement: true, accessToken: sessionB.accessToken });
  expect(replaced.outcome).toBe("replaced");
  return { user, phoneA, phoneB, sessionB };
}

describe("Device proof (cryptography)", () => {
  it("accepts a proof signed by the real client code; fingerprint is the SHA-256 of the public key", () => {
    const key = newPhoneKey();
    const proof = proofFor(key, "ctx");
    const result = verifyDeviceProof(proof, "ctx");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.fingerprint).toBe(deviceFingerprintOf(publicKeyHexFromPrivate(key)));
  });

  it("rejects a proof used under a different context (no replay across endpoints)", () => {
    const proof = proofFor(newPhoneKey(), "otp:08011111111");
    const result = verifyDeviceProof(proof, "otp:08022222222");
    expect(result).toEqual({ ok: false, reason: "signature_mismatch" });
  });

  it("rejects a tampered signature, a forged/expired challenge, and an off-curve public key", () => {
    const key = newPhoneKey();
    const proof = proofFor(key, "ctx");
    const flipped = proof.signature.slice(0, -1) + (proof.signature.endsWith("0") ? "1" : "0");
    expect(verifyDeviceProof({ ...proof, signature: flipped }, "ctx").ok).toBe(false);

    const stale = issueDeviceChallenge(Date.now() - 10 * 60_000).challenge;
    const staleProof = signDeviceProof(key, stale, "ctx");
    expect(verifyDeviceProof(staleProof, "ctx")).toEqual({ ok: false, reason: "invalid_or_expired_challenge" });

    const parts = proof.challenge.split(".");
    const forged = signDeviceProof(key, `${parts[0]}.${"a".repeat(32)}.${parts[2]}`, "ctx");
    expect(verifyDeviceProof(forged, "ctx")).toEqual({ ok: false, reason: "invalid_or_expired_challenge" });

    const offCurve = { ...proof, publicKey: "04" + "00".repeat(64) };
    expect(verifyDeviceProof(offCurve, "ctx")).toEqual({ ok: false, reason: "invalid_public_key" });
  });
});

describe("First binding, same device, reinstall", () => {
  it("first binding is free (no restriction); the same device re-recognised later stays unrestricted", async () => {
    const user = await createTestUser("devbind-first");
    const phone = newPhoneKey();

    const first = await activate(user.userId, phone, { allowReplacement: false });
    expect(first.outcome).toBe("bound_first");
    expect(first.activationKind).toBe("first");
    expect(await getNewDeviceRestriction(user.userId)).toBeNull();
    expect(await boundRows(user.userId)).toHaveLength(1);

    // logout → login, or delete + reinstall on iOS (Keychain keeps the key): same key again.
    const again = await activate(user.userId, phone, { allowReplacement: false });
    expect(again.outcome).toBe("unchanged");
    expect(again.activationKind).toBe("first");
    expect(await getNewDeviceRestriction(user.userId)).toBeNull();
    expect(await boundRows(user.userId)).toHaveLength(1);

    // No new-device event is emitted for a first binding or a re-recognition.
    const { data: events } = await supabase.from("events").select("id").eq("aggregate_id", user.userId).eq("event_type", "new_device_login");
    expect(events ?? []).toHaveLength(0);

    // Normal limits: an external withdrawal well above ₦20,000 is not touched by the new-device rule.
    const rule = await enforceRules(user.userId, "withdraw", { amount: 40_000 });
    expect(rule.allowed).toBe(true);
  });

  it("activation never kills the caller's own session, even when login tracking already recorded it (regression)", async () => {
    // First binding: the session already has a row (device_id NULL) from login tracking.
    const user = await createTestUser("devbind-ownsession");
    const s1 = await realSession(user.email);
    await supabase.from("sessions").insert({ session_id: s1.sessionId, user_id: user.userId, device_id: null, is_active: true });
    const first = await activate(user.userId, newPhoneKey(), { allowReplacement: false, accessToken: s1.accessToken });
    expect(first.outcome).toBe("bound_first");
    const { data: row1 } = await supabase.from("sessions").select("is_active, device_id").eq("session_id", s1.sessionId).single();
    expect(row1).toEqual({ is_active: true, device_id: first.deviceId });
    const gate1 = fakeReqRes(user.userId, s1.accessToken);
    await requireBoundDevice(gate1.req, gate1.res, gate1.next);
    expect(gate1.next).toHaveBeenCalledTimes(1);

    // Replacement: the new session (pre-recorded the same way) survives; the old one dies.
    const s2 = await realSession(user.email);
    await supabase.from("sessions").insert({ session_id: s2.sessionId, user_id: user.userId, device_id: null, is_active: true });
    const replaced = await activate(user.userId, newPhoneKey(), { allowReplacement: true, accessToken: s2.accessToken });
    expect(replaced.outcome).toBe("replaced");
    const { data: row2 } = await supabase.from("sessions").select("is_active, device_id").eq("session_id", s2.sessionId).single();
    expect(row2).toEqual({ is_active: true, device_id: replaced.deviceId });
    const { data: oldRow } = await supabase.from("sessions").select("is_active").eq("session_id", s1.sessionId).single();
    expect(oldRow!.is_active).toBe(false);
  });

  it("a different device is refused without a fresh OTP — and nothing changes", async () => {
    const user = await createTestUser("devbind-noreplace");
    const phoneA = newPhoneKey();
    await activate(user.userId, phoneA, { allowReplacement: false });
    const before = await boundRows(user.userId);

    const attempt = await activate(user.userId, newPhoneKey(), { allowReplacement: false });
    expect(attempt.outcome).toBe("verification_required");

    const after = await boundRows(user.userId);
    expect(after).toHaveLength(1);
    expect(after[0].device_id).toBe(before[0].device_id);
  });
});

describe("New device activation (replacement)", () => {
  it("binds the new device, unbinds the old, revokes the old device's sessions, and notifies", async () => {
    const user = await createTestUser("devbind-replace");
    const phoneA = newPhoneKey();
    const phoneB = newPhoneKey();

    const sessionA = await realSession(user.email);
    const bound = await activate(user.userId, phoneA, { allowReplacement: false, accessToken: sessionA.accessToken });
    expect(bound.outcome).toBe("bound_first");

    // Phone A's session works for money movement while it is the bound device.
    const okA = fakeReqRes(user.userId, sessionA.accessToken);
    await requireBoundDevice(okA.req, okA.res, okA.next);
    expect(okA.next).toHaveBeenCalledTimes(1);

    // Phone B signs in with a fresh OTP → replacement.
    const sessionB = await realSession(user.email);
    const replaced = await activate(user.userId, phoneB, { allowReplacement: true, accessToken: sessionB.accessToken });
    expect(replaced.outcome).toBe("replaced");
    expect(replaced.activationKind).toBe("replacement");
    expect(replaced.previousDeviceId).toBe(bound.deviceId);

    // Exactly one bound device; the old row is kept (history), unbound.
    const rows = await boundRows(user.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].device_id).toBe(replaced.deviceId);
    const { data: old } = await supabase.from("devices").select("is_bound, unbound_at, activated_at").eq("device_id", bound.deviceId!).single();
    expect(old!.is_bound).toBe(false);
    expect(old!.unbound_at).toBeTruthy();
    expect(old!.activated_at).toBeTruthy();

    // Old device is revoked: session row inactive, authMiddleware rejects it, and the money gate rejects it.
    const { data: sessRow } = await supabase.from("sessions").select("is_active").eq("session_id", sessionA.sessionId).single();
    expect(sessRow!.is_active).toBe(false);
    const authOld = fakeReqRes(user.userId, sessionA.accessToken);
    await authMiddleware(authOld.req, authOld.res, () => authOld.next());
    expect(authOld.next).not.toHaveBeenCalled();
    expect(authOld.statusMock).toHaveBeenCalledWith(401);
    const gateOld = fakeReqRes(user.userId, sessionA.accessToken);
    await requireBoundDevice(gateOld.req, gateOld.res, gateOld.next);
    expect(gateOld.next).not.toHaveBeenCalled();
    expect(gateOld.statusMock).toHaveBeenCalledWith(403);
    expect(gateOld.jsonMock.mock.calls[0][0].code).toBe("DEVICE_NOT_VERIFIED");

    // New device works, and is inside the 24-hour window.
    const gateNew = fakeReqRes(user.userId, sessionB.accessToken);
    await requireBoundDevice(gateNew.req, gateNew.res, gateNew.next);
    expect(gateNew.next).toHaveBeenCalledTimes(1);
    const restriction = await getNewDeviceRestriction(user.userId);
    expect(restriction).not.toBeNull();
    const hours = (new Date(restriction!.windowEndsAt).getTime() - new Date(restriction!.windowStartedAt).getTime()) / 3_600_000;
    expect(hours).toBe(24);

    // Same SR-09 / SR-11 events a new-device login has always produced.
    const { data: events } = await supabase.from("events").select("event_type").eq("aggregate_id", user.userId).in("event_type", ["new_device_login", "device_registered"]);
    expect((events ?? []).map(e => e.event_type).sort()).toEqual(["device_registered", "new_device_login"]);
  });

  it("a replaced phone that comes back is itself a replacement (OTP + cap), never a free re-bind", async () => {
    const { user, phoneA } = await userWithNewDevice("comeback");
    const noOtp = await activate(user.userId, phoneA, { allowReplacement: false });
    expect(noOtp.outcome).toBe("verification_required");
    const withOtp = await activate(user.userId, phoneA, { allowReplacement: true });
    expect(withOtp.outcome).toBe("replaced");
    expect(await boundRows(user.userId)).toHaveLength(1);
  });

  it("concurrent activations never leave two bound devices", async () => {
    const user = await createTestUser("devbind-race");
    await activate(user.userId, newPhoneKey(), { allowReplacement: false });
    const results = await Promise.all([
      activate(user.userId, newPhoneKey(), { allowReplacement: true }),
      activate(user.userId, newPhoneKey(), { allowReplacement: true }),
      activate(user.userId, newPhoneKey(), { allowReplacement: true }),
    ]);
    expect(results.every(r => r.outcome === "replaced")).toBe(true);
    expect(await boundRows(user.userId)).toHaveLength(1);

    const fresh = await createTestUser("devbind-race-first");
    const firsts = await Promise.all([
      activate(fresh.userId, newPhoneKey(), { allowReplacement: false }),
      activate(fresh.userId, newPhoneKey(), { allowReplacement: false }),
    ]);
    expect(firsts.map(r => r.outcome).sort()).toEqual(["bound_first", "verification_required"]);
    expect(await boundRows(fresh.userId)).toHaveLength(1);
  });

  it("removing the bound device unbinds it (row kept) — the next binding is NOT free", async () => {
    const user = await createTestUser("devbind-remove");
    const phoneA = newPhoneKey();
    const bound = await activate(user.userId, phoneA, { allowReplacement: false });

    const removed = await removeDevice(user.userId, bound.deviceId!);
    expect(removed.success).toBe(true);
    const { data: row } = await supabase.from("devices").select("device_id, is_bound").eq("device_id", bound.deviceId!).maybeSingle();
    expect(row).toBeTruthy();
    expect(row!.is_bound).toBe(false);

    const attacker = await activate(user.userId, newPhoneKey(), { allowReplacement: false });
    expect(attacker.outcome).toBe("verification_required");
    const viaOtp = await activate(user.userId, newPhoneKey(), { allowReplacement: true });
    expect(viaOtp.outcome).toBe("replaced");
    expect(viaOtp.activationKind).toBe("replacement");
  });
});

describe("₦20,000 cumulative external-outflow cap (first 24h after a replacement)", () => {
  it("blocks external outflow beyond ₦20,000 cumulatively across withdraw/airtime/data/bill", async () => {
    const { user } = await userWithNewDevice("cap");

    expect((await enforceRules(user.userId, "withdraw", { amount: 15_000 })).allowed).toBe(true);
    await insertTx(user.userId, "withdrawal", "success", 15_000);

    const over = await enforceRules(user.userId, "withdraw", { amount: 6_000 });
    expect(over.allowed).toBe(false);
    expect(over.ruleId).toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
    expect(over.reason).toContain("₦5,000");

    // Exactly up to the cap is allowed; a different external type shares the same allowance.
    expect((await enforceRules(user.userId, "airtime", { amount: 5_000 })).allowed).toBe(true);
    await insertTx(user.userId, "airtime", "pending", 5_000); // in-flight counts

    for (const action of ["withdraw", "airtime", "data", "bill"] as const) {
      const blocked = await enforceRules(user.userId, action, { amount: 100 });
      expect(blocked.allowed, action).toBe(false);
      expect(blocked.ruleId, action).toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
    }
    expect(NEW_DEVICE_OUTFLOW_CAP).toBe(20_000);
  });

  it("group contributions and deposits neither consume nor hit the allowance; a CHiUBA-to-CHiUBA transfer IS capped and shares the same budget (approved policy 2026-11-08)", async () => {
    const { user } = await userWithNewDevice("exempt");

    // Contributions and deposits are NOT restricted on a newly replaced device (customers must be able to meet group commitments and receive money): ₦110,000 of them uses none of the allowance.
    await insertTx(user.userId, "contribution", "success", 10_000);
    await insertTx(user.userId, "deposit", "success", 100_000);

    // A full ₦20,000 external payment is still allowed.
    expect((await enforceRules(user.userId, "withdraw", { amount: 20_000 })).allowed).toBe(true);
    // APPROVED POLICY (founder, 2026-11-08): a CHiUBA-to-CHiUBA transfer on a newly replaced device is capped and shares the SAME ₦20,000 budget as external payments.
    const bigTransfer = await enforceRules(user.userId, "transfer", { amount: 30_000 });
    expect(bigTransfer.allowed).toBe(false); expect(bigTransfer.ruleId).toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
    expect((await enforceRules(user.userId, "transfer", { amount: 20_000 })).allowed).toBe(true);   // within the budget
    expect((await enforceRules(user.userId, "deposit", { amount: 100_000 })).allowed).toBe(true);
    const contribution = await enforceRules(user.userId, "contribution", { amount: 30_000 });
    expect(contribution.ruleId).not.toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
  });

  it("failed and reversed payments do not count (the money came back)", async () => {
    const { user } = await userWithNewDevice("failed");
    await insertTx(user.userId, "withdrawal", "failed", 15_000);
    await insertTx(user.userId, "airtime", "reversed", 15_000);
    expect((await enforceRules(user.userId, "withdraw", { amount: 20_000 })).allowed).toBe(true);
  });

  it("normal limits resume after 24 hours", async () => {
    const { user } = await userWithNewDevice("expiry");
    expect((await enforceRules(user.userId, "withdraw", { amount: 30_000 })).allowed).toBe(false);

    await supabase.from("devices").update({ activated_at: new Date(Date.now() - 25 * 3_600_000).toISOString() }).eq("user_id", user.userId).eq("is_bound", true);
    expect(await getNewDeviceRestriction(user.userId)).toBeNull();
    expect((await enforceRules(user.userId, "withdraw", { amount: 30_000 })).allowed).toBe(true);
  });

  it("existing CBN tier limits still apply on top (a ₦50k+ outflow is still blocked by the tier rule)", async () => {
    const user = await createTestUser("devbind-tier");
    await activate(user.userId, newPhoneKey(), { allowReplacement: false });
    const rule = await enforceRules(user.userId, "withdraw", { amount: 60_000 });
    expect(rule.allowed).toBe(false);
    expect(rule.ruleId).not.toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP); // tier rule, not the new-device rule
  });
});

describe("Money-movement gate (requireBoundDevice)", () => {
  it("lets through accounts that have never been bound (pre-feature behaviour unchanged)", async () => {
    const user = await createTestUser("devbind-gate-legacy");
    const session = await realSession(user.email);
    const { req, res, next } = fakeReqRes(user.userId, session.accessToken);
    await requireBoundDevice(req, res, next);
    expect(next).toHaveBeenCalledTimes(1);
  });

  it("once bound, blocks: no token, a session with no row, and a session recorded on another device", async () => {
    const user = await createTestUser("devbind-gate");
    const goodSession = await realSession(user.email);
    await activate(user.userId, newPhoneKey(), { allowReplacement: false, accessToken: goodSession.accessToken });

    const ok = fakeReqRes(user.userId, goodSession.accessToken);
    await requireBoundDevice(ok.req, ok.res, ok.next);
    expect(ok.next).toHaveBeenCalledTimes(1);

    const noToken = fakeReqRes(user.userId, null);
    await requireBoundDevice(noToken.req, noToken.res, noToken.next);
    expect(noToken.next).not.toHaveBeenCalled();
    expect(noToken.statusMock).toHaveBeenCalledWith(403);

    // A valid Supabase session that was never recorded against the bound device (e.g. minted by some other path).
    const stray = await realSession(user.email);
    const unrecorded = fakeReqRes(user.userId, stray.accessToken);
    await requireBoundDevice(unrecorded.req, unrecorded.res, unrecorded.next);
    expect(unrecorded.next).not.toHaveBeenCalled();
    expect(unrecorded.statusMock).toHaveBeenCalledWith(403);

    // Recorded, but against a different (unbound) device row.
    const { data: other } = await supabase.from("devices").insert({ user_id: user.userId, device_fingerprint: `zz-legacy-${Date.now()}`, trusted: false }).select("device_id").single();
    await supabase.from("sessions").insert({ session_id: stray.sessionId, user_id: user.userId, device_id: other!.device_id, is_active: true });
    const wrongDevice = fakeReqRes(user.userId, stray.accessToken);
    await requireBoundDevice(wrongDevice.req, wrongDevice.res, wrongDevice.next);
    expect(wrongDevice.next).not.toHaveBeenCalled();
    expect(wrongDevice.statusMock).toHaveBeenCalledWith(403);
  });
});

describe("Route wiring — the gate sits on every money-movement route", () => {
  type Layer = { route?: { path: string; methods: Record<string, boolean>; stack: { handle: unknown }[] } };
  function gated(router: unknown, path: string): boolean {
    const layers = (router as { stack: Layer[] }).stack;
    const layer = layers.find(l => l.route?.path === path && l.route.methods.post);
    if (!layer?.route) throw new Error(`route POST ${path} not found`);
    return layer.route.stack.some(s => s.handle === requireBoundDevice);
  }

  it.each([
    ["wallet", walletRouter, ["/deposit", "/transfer", "/withdraw"]],
    ["utilities", utilitiesRouter, ["/airtime", "/data", "/bill"]],
    ["groups", groupsRouter, ["/contribute", "/:groupId/emergency-fund/repay"]],
  ] as const)("%s", (_name, router, paths) => {
    for (const path of paths) expect(gated(router, path), path).toBe(true);
  });
});

describe("Session-issuing paths (bindDeviceOnSessionIssue — used by /verify-otp and /login)", () => {
  it("an existing customer must present a device proof", async () => {
    const user = await createTestUser("devbind-sess-noproof");
    const result = await bindDeviceOnSessionIssue({ userId: user.userId, rawProof: undefined, context: "otp:0700", allowReplacement: true, accessToken: null, ip: null, skipIfNoUserRow: true });
    expect(result).toMatchObject({ ok: false, status: 400, code: "DEVICE_CREDENTIAL_REQUIRED" });
  });

  it("a brand-new signup (no users row yet) is not blocked and binds later", async () => {
    const result = await bindDeviceOnSessionIssue({ userId: uuidv4(), rawProof: undefined, context: "otp:0700", allowReplacement: true, accessToken: null, ip: null, skipIfNoUserRow: true });
    expect(result).toEqual({ ok: true });
  });

  it("rejects a proof made for a different phone number", async () => {
    const user = await createTestUser("devbind-sess-ctx");
    const proof = proofFor(newPhoneKey(), "otp:08011111111");
    const result = await bindDeviceOnSessionIssue({ userId: user.userId, rawProof: proof, context: "otp:08022222222", allowReplacement: true, accessToken: null, ip: null, skipIfNoUserRow: true });
    expect(result).toMatchObject({ ok: false, status: 400, code: "INVALID_DEVICE_PROOF" });
  });

  it("OTP sign-in on a new phone replaces the device and reports the 24h window; password-only sign-in never does", async () => {
    const user = await createTestUser("devbind-sess-flow");
    const phoneA = newPhoneKey();
    const phoneB = newPhoneKey();
    const first = await bindDeviceOnSessionIssue({ userId: user.userId, rawProof: proofFor(phoneA, "otp:0701"), context: "otp:0701", allowReplacement: true, accessToken: null, ip: null, skipIfNoUserRow: true });
    expect(first).toMatchObject({ ok: true, activation: "bound_first" });

    const passwordOnly = await bindDeviceOnSessionIssue({ userId: user.userId, rawProof: proofFor(phoneB, "login:x"), context: "login:x", allowReplacement: false, accessToken: null, ip: null, skipIfNoUserRow: false });
    expect(passwordOnly).toMatchObject({ ok: false, status: 403, code: "NEW_DEVICE_VERIFICATION_REQUIRED" });

    const viaOtp = await bindDeviceOnSessionIssue({ userId: user.userId, rawProof: proofFor(phoneB, "otp:0701"), context: "otp:0701", allowReplacement: true, accessToken: null, ip: null, skipIfNoUserRow: true });
    expect(viaOtp).toMatchObject({ ok: true, activation: "replaced" });
    expect((viaOtp as { restrictedUntil?: string }).restrictedUntil).toBeTruthy();
  });
});

describe("HTTP routes (real auth router)", () => {
  let server: Server;
  let base = "";

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use("/auth", authRouter);
    await new Promise<void>(resolve => { server = app.listen(0, () => resolve()); });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  async function post(path: string, body: unknown, token?: string) {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: await res.json() as Record<string, unknown> };
  }

  it("issues a challenge without authentication", async () => {
    const res = await fetch(`${base}/auth/device/challenge`);
    const body = await res.json() as { success: boolean; challenge: string };
    expect(res.status).toBe(200);
    expect(body.challenge.split(".")).toHaveLength(3);
  });

  it("legacy login (no device, never bound) still works exactly as before", async () => {
    const user = await createTestUser("devbind-http-legacy");
    const res = await post("/auth/login", { email: user.email, password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.body.token).toBeTruthy();
  });

  it("POST /auth/device/bind: needs auth; binds first; re-confirms same device; refuses a different one; rejects a bad proof", async () => {
    const user = await createTestUser("devbind-http-bind");
    const unauth = await post("/auth/device/bind", {});
    expect(unauth.status).toBe(401);

    const login = await post("/auth/login", { email: user.email, password: PASSWORD });
    const token = login.body.token as string;
    const phone = newPhoneKey();

    const bad = await post("/auth/device/bind", proofFor(phone, "bind:someone-else"), token);
    expect(bad.status).toBe(400);
    expect(bad.body.code).toBe("INVALID_DEVICE_PROOF");

    const first = await post("/auth/device/bind", proofFor(phone, `bind:${user.userId}`), token);
    expect(first.status).toBe(200);
    expect(first.body.outcome).toBe("bound_first");
    expect(first.body.newDeviceRestrictedUntil).toBeNull();

    const again = await post("/auth/device/bind", proofFor(phone, `bind:${user.userId}`), token);
    expect(again.status, JSON.stringify(again.body)).toBe(200);
    expect(again.body.outcome).toBe("unchanged");

    const other = await post("/auth/device/bind", proofFor(newPhoneKey(), `bind:${user.userId}`), token);
    expect(other.status).toBe(403);
    expect(other.body.code).toBe("NEW_DEVICE_VERIFICATION_REQUIRED");
    expect(await boundRows(user.userId)).toHaveLength(1);
  });

  it("POST /auth/login for a bound account: needs the bound device; a different device is refused and gets no usable session", async () => {
    const user = await createTestUser("devbind-http-login");
    const phone = newPhoneKey();
    await activate(user.userId, phone, { allowReplacement: false });

    const noDevice = await post("/auth/login", { email: user.email, password: PASSWORD });
    expect(noDevice.status).toBe(400);
    expect(noDevice.body.code).toBe("DEVICE_CREDENTIAL_REQUIRED");

    const same = await post("/auth/login", { email: user.email, password: PASSWORD, device: proofFor(phone, `login:${user.email}`) });
    expect(same.status).toBe(200);
    expect(same.body.token).toBeTruthy();
    const gate = fakeReqRes(user.userId, same.body.token as string);
    await requireBoundDevice(gate.req, gate.res, gate.next);
    expect(gate.next).toHaveBeenCalledTimes(1); // the login's session is recorded against the bound device

    const different = await post("/auth/login", { email: user.email, password: PASSWORD, device: proofFor(newPhoneKey(), `login:${user.email}`) });
    expect(different.status).toBe(403);
    expect(different.body.code).toBe("NEW_DEVICE_VERIFICATION_REQUIRED");
    expect(different.body.token).toBeUndefined();
    expect((await boundRows(user.userId))[0].device_fingerprint).toBe(deviceFingerprintOf(publicKeyHexFromPrivate(phone)));
  });
});

describe("Direct bound-device lookup", () => {
  it("returns null for an unbound account and the bound row otherwise", async () => {
    const user = await createTestUser("devbind-lookup");
    expect(await getBoundDevice(user.userId)).toBeNull();
    await activate(user.userId, newPhoneKey(), { allowReplacement: false });
    const bound = await getBoundDevice(user.userId);
    expect(bound?.activation_kind).toBe("first");
  });
});

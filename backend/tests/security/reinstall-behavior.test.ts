import { describe, it, expect } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";
import {
  issueDeviceChallenge, verifyDeviceProof, parseDeviceProof, activateDevice,
  getNewDeviceRestriction, deviceFingerprintOf, getBoundDevice,
} from "../../src/lib/deviceBinding";
import { signDeviceProof, publicKeyHexFromPrivate } from "../../../src/lib/deviceProof";

// Reinstall behaviour. What the system DOES, what it deliberately does NOT do.
//
//  • iOS: the Keychain survives delete + reinstall, so the reinstalled app
//    presents the SAME key → recognised, no OTP, no cap. (Platform expectation,
//    unverified on a phone — docs/testing/MOCK_MODE_TESTING_BLOCKERS.md #12.)
//  • Android: expo-secure-store 15.0.8 documents/implements that after a
//    reinstall the Keystore key is gone and the stored value is "impossible to
//    decrypt" (SecureStoreModule.kt) → the app generates a NEW key. The server
//    cannot tell that apart from a different phone, and must not guess: it is a
//    new device → OTP + the ₦20,000 / 24h cap. Recognising the same Android
//    phone securely needs a native capability (Play Integrity / Block Store) —
//    see docs/CBN_DEVICE_BINDING_IMPLEMENTATION.md. Until then this is the
//    safe, conservative behaviour, and these tests pin that it can never be
//    bypassed by anything a client can send.

function newPhoneKey(): string { return crypto.randomBytes(32).toString("hex"); }

async function activate(userId: string, key: string, allowReplacement: boolean, extras: Record<string, unknown> = {}) {
  const { challenge } = issueDeviceChallenge();
  const signed = signDeviceProof(key, challenge, `test:${userId}`, { deviceType: "android", osVersion: "14" });
  // What an attacker-controlled client could add on top: user-supplied "identifiers".
  const raw = { ...signed, ...extras };
  const parsed = parseDeviceProof(raw);
  if (parsed === null || parsed === "invalid") throw new Error("parse failed");
  const v = verifyDeviceProof(parsed, `test:${userId}`);
  if (!v.ok) throw new Error(v.reason);
  return { parsed, result: await activateDevice({ userId, proof: parsed, fingerprint: v.fingerprint, allowReplacement }) };
}

describe("Reinstall: iOS-like (key persisted) vs Android-like (key lost)", () => {
  it("iOS-like reinstall: same key → recognised, no OTP, no restriction, no new-device event", async () => {
    const user = await createTestUser("reinstall-ios");
    const key = newPhoneKey();
    await activate(user.userId, key, false);

    const again = await activate(user.userId, key, false);        // same key after reinstall
    expect(again.result.outcome).toBe("unchanged");
    expect(await getNewDeviceRestriction(user.userId)).toBeNull();
    const rule = await enforceRules(user.userId, "withdraw", { amount: 40_000 });
    expect(rule.allowed).toBe(true);
    const { data: events } = await supabase.from("events").select("id").eq("aggregate_id", user.userId).eq("event_type", "new_device_login");
    expect(events ?? []).toHaveLength(0);
  });

  it("Android-like reinstall: a brand-new key is NEVER silently accepted — OTP is required, and the cap applies afterwards", async () => {
    const user = await createTestUser("reinstall-android");
    const originalKey = newPhoneKey();
    const first = await activate(user.userId, originalKey, false);
    expect(first.result.outcome).toBe("bound_first");

    const reinstalledKey = newPhoneKey();                           // Keystore wiped → new key

    // 1) Without OTP (bearer token / password only): refused, nothing changes.
    const noOtp = await activate(user.userId, reinstalledKey, false);
    expect(noOtp.result.outcome).toBe("verification_required");
    expect((await getBoundDevice(user.userId))!.device_fingerprint).toBe(deviceFingerprintOf(publicKeyHexFromPrivate(originalKey)));

    // 2) With a fresh OTP: allowed as a REPLACEMENT — cap active, never "first".
    const withOtp = await activate(user.userId, reinstalledKey, true);
    expect(withOtp.result.outcome).toBe("replaced");
    expect(withOtp.result.activationKind).toBe("replacement");
    expect(await getNewDeviceRestriction(user.userId)).not.toBeNull();
    const capped = await enforceRules(user.userId, "withdraw", { amount: 25_000 });
    expect(capped.allowed).toBe(false);
    expect(capped.ruleId).toBe(ENFORCEMENT_RULES.NEW_DEVICE_OUTFLOW_CAP);
  });
});

describe("The server never trusts a client-supplied device identifier", () => {
  it("parseDeviceProof drops everything except the proof fields (androidId / deviceId / deviceFingerprint / imei are ignored)", () => {
    const key = newPhoneKey();
    const { challenge } = issueDeviceChallenge();
    const signed = signDeviceProof(key, challenge, "ctx", { deviceType: "android", osVersion: "14" });
    const parsed = parseDeviceProof({ ...signed, androidId: "9774d56d682e549c", deviceId: "abc", deviceFingerprint: "f".repeat(64), imei: "490154203237518", isBound: true });
    expect(parsed).not.toBeNull();
    expect(parsed).not.toBe("invalid");
    expect(Object.keys(parsed as object).sort()).toEqual(["challenge", "deviceType", "osVersion", "publicKey", "signature"]);
  });

  it("a new key claiming the bound device's fingerprint/IDs still cannot masquerade as it", async () => {
    const user = await createTestUser("reinstall-masquerade");
    const original = newPhoneKey();
    await activate(user.userId, original, false);
    const boundFingerprint = deviceFingerprintOf(publicKeyHexFromPrivate(original));

    // Attacker (or an unrecognised reinstall) sends a different key but asserts the old identity.
    const attempt = await activate(user.userId, newPhoneKey(), false, {
      deviceFingerprint: boundFingerprint, deviceId: boundFingerprint, androidId: "9774d56d682e549c", isBound: true,
    });
    expect(attempt.result.outcome).toBe("verification_required");
    expect((await getBoundDevice(user.userId))!.device_fingerprint).toBe(boundFingerprint);
  });

  it("the fingerprint is purely a function of the public key", () => {
    const key = newPhoneKey();
    const pub = publicKeyHexFromPrivate(key);
    const { challenge } = issueDeviceChallenge();
    const p1 = signDeviceProof(key, challenge, "a", { deviceType: "ios", osVersion: "17" });
    const p2 = signDeviceProof(key, issueDeviceChallenge().challenge, "b", { deviceType: "android", osVersion: "14" });
    const v1 = verifyDeviceProof(p1, "a");
    const v2 = verifyDeviceProof(p2, "b");
    expect(v1.ok && v2.ok).toBe(true);
    if (v1.ok && v2.ok) {
      expect(v1.fingerprint).toBe(v2.fingerprint);
      expect(v1.fingerprint).toBe(deviceFingerprintOf(pub));
    }
  });

  it("no server code reads a hardware identifier from a request (static guard)", () => {
    const srcRoot = path.join(__dirname, "../../src");
    const files = ["lib/deviceBinding.ts", "routes/auth.ts", "middleware/requireBoundDevice.ts"];
    for (const f of files) {
      const code = fs.readFileSync(path.join(srcRoot, f), "utf8").split(/\r?\n/).map(l => l.replace(/\/\/.*$/, "")).join("\n");
      expect(code, f).not.toMatch(/\b(imei|androidId|android_id|advertisingId|macAddress|serialNumber)\b/i);
    }
  });
});

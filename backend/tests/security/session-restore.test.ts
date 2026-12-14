import { describe, it, expect, vi, beforeEach } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import type { Request, Response } from "express";
import { createAuthClient } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { signedHeaders } from "../helpers/deviceSigning";
import { issueDeviceChallenge, verifyDeviceProof, activateDevice, getBoundDevice } from "../../src/lib/deviceBinding";
import { removeDevice } from "../../src/lib/deviceTracking";
import { requireBoundDevice } from "../../src/middleware/requireBoundDevice";
import { requireDeviceSignature } from "../../src/middleware/requireDeviceSignature";
import { signDeviceProof } from "../../../src/lib/deviceProof";
import { createDeviceKeyManager, type KeyStorage } from "../../../src/lib/deviceKeyCore";
import { createDeviceOnlyItems, deviceOnlyName, type SecureBackend } from "../../../src/lib/secureItems";

// A restored backup or a copied session token must not independently authorise
// anything protected on another phone. Three layers, each tested:
//  1. client storage: session secrets are device-only (never in backups) and
//     existing installs migrate safely;
//  2. the device key is device-only and not clearable by sign-out;
//  3. the SERVER does not trust local storage settings at all: a copied token
//     without the bound device's key is refused on every money route.

// ── Faithful fake of expo-secure-store ───────────────────────────────────────
// Mirrors the module's real behaviour verified in node_modules/expo-secure-store
// (ios/SecureStoreModule.swift): setItemAsync on an EXISTING item only updates
// the value and keeps its original accessibility.
type FakeItem = { value: string; deviceOnly: boolean };
const fakeStore = new Map<string, FakeItem>();
const WHEN_UNLOCKED_THIS_DEVICE_ONLY = "WHEN_UNLOCKED_THIS_DEVICE_ONLY";

vi.mock("expo-secure-store", () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: "WHEN_UNLOCKED_THIS_DEVICE_ONLY",
  getItemAsync: async (key: string) => fakeStore.get(key)?.value ?? null,
  setItemAsync: async (key: string, value: string, options?: { keychainAccessible?: string }) => {
    const existing = fakeStore.get(key);
    if (existing) { existing.value = value; return; }             // update-in-place: accessibility unchanged
    fakeStore.set(key, { value, deviceOnly: options?.keychainAccessible === "WHEN_UNLOCKED_THIS_DEVICE_ONLY" });
  },
  deleteItemAsync: async (key: string) => { fakeStore.delete(key); },
}));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: async (_alg: string, data: string) => crypto.createHash("sha256").update(data, "utf8").digest("hex"),
  // session.ts and deviceKey.ts draw their random bytes from Crypto.getRandomBytes: back it with Node's real CSPRNG so the mock does not hide a missing export.
  getRandomBytes: (n: number) => new Uint8Array(crypto.randomBytes(n)),
}));

// Imported AFTER the mocks above are registered (vi.mock is hoisted).
import * as session from "../../../src/lib/session";

// What an encrypted iCloud/iTunes backup restore would carry onto another
// phone: only items that are NOT device-only.
function restoredFromBackup(): Map<string, string> {
  const out = new Map<string, string>();
  for (const [k, v] of fakeStore) if (!v.deviceOnly) out.set(k, v.value);
  return out;
}

const SESSION = { accessToken: "access-token-123", refreshToken: "refresh-token-456", userId: "00000000-0000-0000-0000-000000000001", phone: "08012345678" };

beforeEach(() => { fakeStore.clear(); });

describe("Client session storage: device-only, backup-proof", () => {
  it("every session secret is written device-only and nothing sensitive is backup-eligible", async () => {
    await session.saveSession(SESSION);
    await session.savePinHash("1234");
    await session.markLivenessVerified();
    await session.updateTokens("access-2", "refresh-2");
    await session.updateStoredPhone("08099999999");

    expect(fakeStore.size).toBeGreaterThan(0);
    for (const [name, item] of fakeStore) expect(item.deviceOnly, name).toBe(true);
    expect(restoredFromBackup().size).toBe(0);                         // a restored backup carries NOTHING
    expect([...fakeStore.keys()].every(k => k.startsWith("v2_"))).toBe(true);

    // …and normal behaviour is intact.
    expect(await session.getSession()).toEqual({ accessToken: "access-2", refreshToken: "refresh-2", userId: SESSION.userId, phone: "08099999999" });
    expect(await session.verifyPin("1234")).toBe(true);
    expect(await session.verifyPin("0000")).toBe(false);
    expect(await session.hasLocalPin()).toBe(true);
    expect(await session.hasCompletedLiveness()).toBe(true);
  });

  it("a phone restored from backup has NO session, PIN or liveness state (it must sign in again with an OTP)", async () => {
    await session.saveSession(SESSION);
    await session.savePinHash("1234");
    const backup = restoredFromBackup();

    fakeStore.clear();                                                  // "the new phone"
    for (const [k, v] of backup) fakeStore.set(k, { value: v, deviceOnly: false });
    expect(await session.getSession()).toBeNull();
    expect(await session.hasLocalPin()).toBe(false);
    expect(await session.verifyPin("1234")).toBe(false);
  });

  it("existing installs migrate: legacy (backup-eligible) items are read, copied device-only, then deleted", async () => {
    // What the previous app version wrote: default accessibility, old names.
    for (const [name, value] of [
      ["chiuba_access_token", SESSION.accessToken], ["chiuba_refresh_token", SESSION.refreshToken],
      ["chiuba_user_id", SESSION.userId], ["chiuba_phone", SESSION.phone],
    ] as const) fakeStore.set(name, { value, deviceOnly: false });
    fakeStore.set("chiuba_pin_hash", { value: crypto.createHash("sha256").update("4321").digest("hex"), deviceOnly: false });

    // Until first launch of the new version, a restored backup WOULD carry these (documented window).
    expect(restoredFromBackup().size).toBe(5);

    expect(await session.getSession()).toEqual(SESSION);                // login works straight after upgrade
    expect(await session.verifyPin("4321")).toBe(true);

    for (const legacy of ["chiuba_access_token", "chiuba_refresh_token", "chiuba_user_id", "chiuba_phone", "chiuba_pin_hash"]) {
      expect(fakeStore.has(legacy), `${legacy} should be gone`).toBe(false);
      expect(fakeStore.get(deviceOnlyName(legacy))?.deviceOnly, legacy).toBe(true);
    }
    expect(restoredFromBackup().size).toBe(0);
    expect(await session.getSession()).toEqual(SESSION);                // and keeps working from the new copy
  });

  it("why new names are required: rewriting an existing item with the device-only option would NOT change its accessibility", async () => {
    const SecureStore = await import("expo-secure-store");
    fakeStore.set("chiuba_access_token", { value: "old", deviceOnly: false });
    await SecureStore.setItemAsync("chiuba_access_token", "new", { keychainAccessible: WHEN_UNLOCKED_THIS_DEVICE_ONLY } as unknown as Parameters<typeof SecureStore.setItemAsync>[2]);
    expect(fakeStore.get("chiuba_access_token")).toEqual({ value: "new", deviceOnly: false });   // still backup-eligible
  });

  it("sign-out clears every session secret (new and legacy copies) but NOT the device key; the biometric preference is ordinary storage", async () => {
    fakeStore.set("chiuba_device_private_key", { value: "a".repeat(64), deviceOnly: true });
    fakeStore.set("chiuba_access_token", { value: "stale-legacy", deviceOnly: false });
    await session.saveSession(SESSION);
    await session.savePinHash("1234");
    await session.markLivenessVerified();
    await session.setBiometricLoginEnabled(false);

    await session.clearSession();
    expect(await session.getSession()).toBeNull();
    expect(await session.hasLocalPin()).toBe(false);
    expect(fakeStore.has("chiuba_access_token")).toBe(false);
    expect([...fakeStore.keys()].filter(k => k.startsWith("v2_"))).toEqual([]);
    expect(fakeStore.get("chiuba_device_private_key")?.value).toBe("a".repeat(64));      // identity survives sign-out
    expect(fakeStore.get("chiuba_biometric_enabled")?.deviceOnly).toBe(false);
  });
});

describe("Migration is crash-safe and never breaks sign-in", () => {
  function backendFrom(map: Map<string, FakeItem>, hooks: { failSet?: (name: string) => boolean; corruptSet?: boolean } = {}): SecureBackend {
    return {
      get: async name => map.get(name)?.value ?? null,
      set: async (name, value, deviceOnly) => {
        if (hooks.failSet?.(name)) throw new Error("keychain busy");
        map.set(name, { value: hooks.corruptSet ? value + "x" : value, deviceOnly });
      },
      delete: async name => { map.delete(name); },
    };
  }

  it("if the device-only copy can't be written, the legacy value is kept AND still returned (sign-in unaffected)", async () => {
    const map = new Map<string, FakeItem>([["tok", { value: "secret", deviceOnly: false }]]);
    const warn = vi.fn();
    let failing = true;
    const items = createDeviceOnlyItems(backendFrom(map, { failSet: () => failing }), warn);
    expect(await items.read("tok")).toBe("secret");
    expect(map.get("tok")?.value).toBe("secret");
    expect(warn).toHaveBeenCalledTimes(1);

    failing = false;                                                    // next launch succeeds
    expect(await items.read("tok")).toBe("secret");
    expect(map.has("tok")).toBe(false);
    expect(map.get(deviceOnlyName("tok"))).toEqual({ value: "secret", deviceOnly: true });
  });

  it("if the copy can't be confirmed by reading it back, the original is NOT deleted", async () => {
    const map = new Map<string, FakeItem>([["tok", { value: "secret", deviceOnly: false }]]);
    const warn = vi.fn();
    const items = createDeviceOnlyItems(backendFrom(map, { corruptSet: true }), warn);
    expect(await items.read("tok")).toBe("secret");
    expect(map.get("tok")?.value).toBe("secret");
    expect(warn).toHaveBeenCalled();
  });

  it("every write the core ever makes is device-only", async () => {
    const calls: boolean[] = [];
    const map = new Map<string, FakeItem>([["legacy", { value: "v", deviceOnly: false }]]);
    const backend = backendFrom(map);
    const items = createDeviceOnlyItems({ ...backend, set: async (n, v, d) => { calls.push(d); return backend.set(n, v, d); } });
    await items.read("legacy");
    await items.write("a", "1");
    await items.write("b", "2");
    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls.every(d => d === true)).toBe(true);
  });
});

describe("Missing device key (restored backup / copied session on a phone with no key)", () => {
  const key = () => crypto.randomBytes(32).toString("hex");
  it("the key manager reports 'no key' for signing and NEVER creates one while asked to sign", async () => {
    const set = vi.fn();
    const storage: KeyStorage = { get: async () => null, set };
    const mgr = createDeviceKeyManager({ storage, randomBytes: n => new Uint8Array(crypto.randomBytes(n)) });
    expect(await mgr.getExisting()).toBeNull();
    expect(set).not.toHaveBeenCalled();
  });

  it("an unusable stored value also reads as 'no key' for signing, and a storage read failure throws rather than guessing", async () => {
    const bad: KeyStorage = { get: async () => "not-a-key", set: async () => undefined };
    expect(await createDeviceKeyManager({ storage: bad, randomBytes: n => new Uint8Array(n) }).getExisting()).toBeNull();
    const broken: KeyStorage = { get: async () => { throw new Error("keystore unavailable"); }, set: async () => undefined };
    await expect(createDeviceKeyManager({ storage: broken, randomBytes: n => new Uint8Array(n) }).getExisting()).rejects.toThrow("keystore unavailable");
    const have = key();
    expect(await createDeviceKeyManager({ storage: { get: async () => have, set: async () => undefined }, randomBytes: n => new Uint8Array(n) }).getExisting()).toBe(have);
  });
});

describe("Server: the backend never trusts local storage — copied / restored / revoked / valid sessions", () => {
  async function loginToken(email: string): Promise<string> {
    const { data, error } = await createAuthClient().auth.signInWithPassword({ email, password: "TestPass123!" });
    if (error || !data.session) throw new Error(error?.message);
    return data.session.access_token;
  }
  async function bind(userId: string, k: string, allowReplacement: boolean, accessToken?: string) {
    const proof = signDeviceProof(k, issueDeviceChallenge().challenge, `test:${userId}`, { deviceType: "ios", osVersion: "17" });
    const v = verifyDeviceProof(proof, `test:${userId}`);
    if (!v.ok) throw new Error(v.reason);
    return activateDevice({ userId, proof, fingerprint: v.fingerprint, allowReplacement, accessToken: accessToken ?? null });
  }
  // Runs the same two middlewares, in the same order, as every money route.
  async function throughGate(userId: string, token: string, headers: Record<string, string> = {}, bodyText = JSON.stringify({ amount: 500 })) {
    const sent = { status: 0, body: {} as { code?: string } };
    const headerMap: Record<string, string> = { authorization: `Bearer ${token}`, ...Object.fromEntries(Object.entries(headers).map(([k2, v]) => [k2.toLowerCase(), v])) };
    const req = {
      userId, method: "POST", originalUrl: "/wallet/withdraw",
      headers: headerMap,
      rawBody: Buffer.from(bodyText),
      header: (name: string) => headerMap[name.toLowerCase()],
    } as unknown as Request;
    const res = { status(code: number) { sent.status = code; return { json: (b: { code?: string }) => { sent.body = b; } }; } } as unknown as Response;
    let passed = false;
    await requireBoundDevice(req, res, () => {
      passed = true;
    });
    if (passed) {
      passed = false;
      await requireDeviceSignature(req, res, () => { passed = true; });
    }
    return { passed, ...sent };
  }

  async function bound(label: string) {
    const user = await createTestUser(`restore-${label}`);
    const token = await loginToken(user.email);
    const k = key();
    await bind(user.userId, k, false, token);
    return { user, token, k };
  }
  const key = () => crypto.randomBytes(32).toString("hex");

  it("valid: the bound phone's own session + its own key passes (normal same-device behaviour)", async () => {
    const { user, token, k } = await bound("valid");
    const body = JSON.stringify({ amount: 500 });
    const r = await throughGate(user.userId, token, signedHeaders(k, "POST", "/wallet/withdraw", body), body);
    expect(r.passed).toBe(true);
  });

  it("copied session token on another phone (no key at all): refused", async () => {
    const { user, token } = await bound("copied");
    const r = await throughGate(user.userId, token);
    expect(r.passed).toBe(false);
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("DEVICE_SIGNATURE_REQUIRED");
  });

  it("restored/copied session on a phone that made its OWN key: refused", async () => {
    const { user, token } = await bound("ownkey");
    const body = JSON.stringify({ amount: 500 });
    const r = await throughGate(user.userId, token, signedHeaders(key(), "POST", "/wallet/withdraw", body), body);
    expect(r.passed).toBe(false);
    expect(r.body.code).toBe("DEVICE_SIGNATURE_INVALID");
  });

  it("REMOVED device: removing the bound device (a bearer-only endpoint) must NOT reopen bearer-only money movement — blocked until re-verified by OTP", async () => {
    const { user, token, k } = await bound("removed");
    const row = await getBoundDevice(user.userId);
    expect((await removeDevice(user.userId, row!.device_id)).success).toBe(true);
    expect(await getBoundDevice(user.userId)).toBeNull();               // no bound device any more…

    const body = JSON.stringify({ amount: 500 });
    // …but the account HAS been bound before, so it is not a never-bound legacy account:
    const bare = await throughGate(user.userId, token);                  // stolen/bare token
    expect(bare.passed).toBe(false);
    expect(bare.body.code).toBe("DEVICE_NOT_VERIFIED");
    const withOldKey = await throughGate(user.userId, token, signedHeaders(k, "POST", "/wallet/withdraw", body), body);
    expect(withOldKey.passed).toBe(false);

    // The signature middleware on its own is also fail-closed for this state (defence in depth).
    let sigPassed = false;
    const sent = { status: 0, code: undefined as string | undefined };
    await requireDeviceSignature(
      { userId: user.userId, method: "POST", originalUrl: "/wallet/withdraw", headers: {}, header: () => undefined, rawBody: Buffer.from(body) } as unknown as Request,
      { status(c: number) { sent.status = c; return { json: (b: { code?: string }) => { sent.code = b.code; } }; } } as unknown as Response,
      () => { sigPassed = true; },
    );
    expect(sigPassed).toBe(false);
    expect(sent.status).toBe(403);
    expect(sent.code).toBe("DEVICE_NOT_VERIFIED");

    // Re-verifying through the OTP sign-in (replacement, with the cap) restores access.
    const newToken = await loginToken(user.email);
    const newKey = key();
    expect((await bind(user.userId, newKey, true, newToken)).outcome).toBe("replaced");
    const ok = await throughGate(user.userId, newToken, signedHeaders(newKey, "POST", "/wallet/withdraw", body), body);
    expect(ok.passed).toBe(true);
  });

  it("revoked device: after the account moves to a new phone, the old phone's token is refused even with the old key", async () => {
    const { user, token: oldToken, k: oldKey } = await bound("revoked");
    const newToken = await loginToken(user.email);
    const newKey = key();
    expect((await bind(user.userId, newKey, true, newToken)).outcome).toBe("replaced");

    const body = JSON.stringify({ amount: 500 });
    const old = await throughGate(user.userId, oldToken, signedHeaders(oldKey, "POST", "/wallet/withdraw", body), body);
    expect(old.passed).toBe(false);
    expect(old.body.code).toBe("DEVICE_NOT_VERIFIED");

    const fresh = await throughGate(user.userId, newToken, signedHeaders(newKey, "POST", "/wallet/withdraw", body), body);
    expect(fresh.passed).toBe(true);
  });
});

describe("Secrets are never logged (static guard)", () => {
  // Drop comments AND the text inside string literals, so only logged *identifiers*
  // (e.g. console.log(accessToken)) are matched, not words in a message like "signature check failed".
  const strip = (text: string) => text
    .split(/\r?\n/).map(l => l.replace(/\/\/.*$/, "")).join("\n")
    .replace(/"(?:[^"\\\n]|\\.)*"/g, '""')
    .replace(/'(?:[^'\\\n]|\\.)*'/g, "''")
    .replace(/`(?:[^`\\]|\\.)*`/g, "``");
  const logsSecret = /console\.\w+\([^)]*\b(token|accessToken|refreshToken|refresh_token|access_token|pin|pinHash|privateKey|signature|challenge|rawBody|password)\b/i;

  it("client session/device code never logs tokens, PINs, keys or signatures", () => {
    for (const f of ["session.ts", "secureItems.ts", "apiClient.ts", "deviceKey.ts", "deviceKeyCore.ts", "deviceProof.ts"]) {
      const code = strip(fs.readFileSync(path.join(__dirname, "../../../src/lib", f), "utf8"));
      expect(code, f).not.toMatch(logsSecret);
    }
  });

  it("server device-binding code never logs tokens, signatures or challenges", () => {
    const root = path.join(__dirname, "../../src");
    for (const f of ["lib/deviceBinding.ts", "lib/deviceRequestSigning.ts", "middleware/requireBoundDevice.ts", "middleware/requireDeviceSignature.ts"]) {
      const code = strip(fs.readFileSync(path.join(root, f), "utf8"));
      expect(code, f).not.toMatch(logsSecret);
    }
  });

  it("session.ts no longer touches sensitive items directly (everything goes through the device-only store)", () => {
    const code = strip(fs.readFileSync(path.join(__dirname, "../../../src/lib/session.ts"), "utf8"));
    const direct = code.match(/SecureStore\.(get|set|delete)ItemAsync\(([A-Z_]+)/g) ?? [];
    expect(direct.every(m => m.includes("BIOMETRIC_ENABLED_KEY"))).toBe(true);
  });
});

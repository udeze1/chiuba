import { describe, it, expect, vi } from "vitest";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { issueDeviceChallenge, verifyDeviceProof, deviceFingerprintOf, parseDeviceProof } from "../../src/lib/deviceBinding";
import { signDeviceProof, publicKeyHexFromPrivate, isValidPrivateKeyHex } from "../../../src/lib/deviceProof";
import { createDeviceKeyManager, type KeyStorage } from "../../../src/lib/deviceKeyCore";

// Key lifecycle (deviceKeyCore.ts) and the server's proof verification. The
// platform pieces (expo-secure-store / expo-crypto) are injected, so this runs
// the exact production logic in plain Node. It proves SAFE FAILURE behaviour;
// it does NOT and cannot prove hardware-backed storage — see
// docs/CBN_DEVICE_BINDING_IMPLEMENTATION.md ("Device key protection").

function memoryStorage(initial: string | null = null) {
  let value = initial;
  const calls = { get: 0, set: 0 };
  const storage: KeyStorage = {
    async get() { calls.get++; return value; },
    async set(v) { calls.set++; value = v; },
  };
  return { storage, calls, peek: () => value };
}

const realRandom = (n: number) => new Uint8Array(crypto.randomBytes(n));

describe("Device key creation", () => {
  it("creates one valid key, persists it, and returns the same key afterwards without rewriting", async () => {
    const mem = memoryStorage();
    const mgr = createDeviceKeyManager({ storage: mem.storage, randomBytes: realRandom });

    const first = await mgr.getOrCreate();
    expect(isValidPrivateKeyHex(first)).toBe(true);
    expect(mem.peek()).toBe(first);
    expect(mem.calls.set).toBe(1);

    const second = await mgr.getOrCreate();
    expect(second).toBe(first);
    expect(mem.calls.set).toBe(1);                       // never rewritten
  });

  it("an existing valid key is never overwritten, even across manager instances (app restarts)", async () => {
    const existing = crypto.randomBytes(32).toString("hex");
    const mem = memoryStorage(existing);
    const random = vi.fn(realRandom);
    const mgr = createDeviceKeyManager({ storage: mem.storage, randomBytes: random });
    expect(await mgr.getOrCreate()).toBe(existing);
    expect(await createDeviceKeyManager({ storage: mem.storage, randomBytes: random }).getOrCreate()).toBe(existing);
    expect(mem.calls.set).toBe(0);
    expect(random).not.toHaveBeenCalled();
  });

  it("20 simultaneous first-time callers get ONE key and ONE write (no split identity)", async () => {
    const mem = memoryStorage();
    // Make reads yield so the callers genuinely interleave.
    const slow: KeyStorage = {
      get: async () => { await new Promise(r => setTimeout(r, 5)); return mem.storage.get(); },
      set: async v => { await new Promise(r => setTimeout(r, 5)); return mem.storage.set(v); },
    };
    const random = vi.fn(realRandom);
    const mgr = createDeviceKeyManager({ storage: slow, randomBytes: random });
    const keys = await Promise.all(Array.from({ length: 20 }, () => mgr.getOrCreate()));
    expect(new Set(keys).size).toBe(1);
    expect(mem.calls.set).toBe(1);
    expect(random).toHaveBeenCalledTimes(1);
    expect(mem.peek()).toBe(keys[0]);
  });
});

describe("Missing, corrupt and failing storage — safe failure", () => {
  it("a storage READ failure never regenerates a key (we can't tell which device this is, so we don't pretend a new one)", async () => {
    const set = vi.fn();
    const mgr = createDeviceKeyManager({
      storage: { get: async () => { throw new Error("keystore unavailable"); }, set },
      randomBytes: realRandom,
    });
    await expect(mgr.getOrCreate()).rejects.toThrow("keystore unavailable");
    expect(set).not.toHaveBeenCalled();
  });

  it("a corrupt/unusable stored value is replaced, and the caller is told", async () => {
    for (const bad of ["", "not-hex", "ab".repeat(31), "00".repeat(32), "ff".repeat(32)]) {
      const mem = memoryStorage(bad);
      const onInvalid = vi.fn();
      const mgr = createDeviceKeyManager({ storage: mem.storage, randomBytes: realRandom, onInvalidStoredKey: onInvalid });
      const key = await mgr.getOrCreate();
      expect(isValidPrivateKeyHex(key), bad).toBe(true);
      expect(key).not.toBe(bad);
      expect(mem.peek()).toBe(key);
      expect(onInvalid).toHaveBeenCalledTimes(1);
    }
  });

  it("a failing WRITE returns no key (never use an unsaved key) and the next attempt can succeed", async () => {
    let failWrites = true;
    const mem = memoryStorage();
    const storage: KeyStorage = {
      get: mem.storage.get,
      set: async v => { if (failWrites) throw new Error("disk full"); return mem.storage.set(v); },
    };
    const mgr = createDeviceKeyManager({ storage, randomBytes: realRandom });
    await expect(mgr.getOrCreate()).rejects.toThrow("disk full");
    expect(mem.peek()).toBeNull();

    failWrites = false;
    const key = await mgr.getOrCreate();               // creation is not stuck in a failed state
    expect(mem.peek()).toBe(key);
  });

  it("a write that silently does not persist is detected (read-back) and no key is returned", async () => {
    const storage: KeyStorage = { get: async () => null, set: async () => undefined };
    const mgr = createDeviceKeyManager({ storage, randomBytes: realRandom });
    await expect(mgr.getOrCreate()).rejects.toThrow(/saved securely/);
  });

  it("invalid random output is retried; persistent failure to produce a valid key throws", async () => {
    const mem = memoryStorage();
    let calls = 0;
    const flaky = (n: number) => (calls++ < 2 ? new Uint8Array(n) : realRandom(n));   // two all-zero keys (invalid), then real
    const key = await createDeviceKeyManager({ storage: mem.storage, randomBytes: flaky }).getOrCreate();
    expect(isValidPrivateKeyHex(key)).toBe(true);
    expect(calls).toBe(3);

    const broken = createDeviceKeyManager({ storage: memoryStorage().storage, randomBytes: n => new Uint8Array(n) });
    await expect(broken.getOrCreate()).rejects.toThrow("Could not create a device key");
  });
});

describe("Server-side proof verification — invalid proofs", () => {
  const ctx = "bind:user-1";
  function valid(key = crypto.randomBytes(32).toString("hex")) {
    return { key, proof: signDeviceProof(key, issueDeviceChallenge().challenge, ctx, { deviceType: "ios", osVersion: "17" }) };
  }

  it("accepts a key produced by the real manager, signed with the real client code", async () => {
    const mgr = createDeviceKeyManager({ storage: memoryStorage().storage, randomBytes: realRandom });
    const key = await mgr.getOrCreate();
    const proof = signDeviceProof(key, issueDeviceChallenge().challenge, ctx);
    const v = verifyDeviceProof(proof, ctx);
    expect(v.ok).toBe(true);
    if (v.ok) expect(v.fingerprint).toBe(deviceFingerprintOf(publicKeyHexFromPrivate(key)));
  });

  it("rejects: a signature from a different key than the claimed public key", () => {
    const a = valid();
    const b = valid();
    expect(verifyDeviceProof({ ...a.proof, publicKey: b.proof.publicKey }, ctx).ok).toBe(false);
  });

  it("rejects: malformed signatures (wrong length, non-hex, all zeros, swapped r/s)", () => {
    const { proof } = valid();
    const r = proof.signature.slice(0, 64);
    const s = proof.signature.slice(64);
    for (const signature of [proof.signature.slice(2), proof.signature + "00", "zz".repeat(64), "00".repeat(64), s + r]) {
      expect(verifyDeviceProof({ ...proof, signature }, ctx).ok, signature.slice(0, 12)).toBe(false);
    }
  });

  it("rejects: malformed or off-curve public keys (compressed form, truncated, non-hex, wrong prefix, point not on curve)", () => {
    const { proof } = valid();
    for (const publicKey of [
      "02" + proof.publicKey.slice(2, 66),        // compressed encoding is not accepted
      proof.publicKey.slice(0, -2),
      "zz".repeat(65),
      "05" + proof.publicKey.slice(2),
      "04" + "11".repeat(64),
    ]) {
      expect(verifyDeviceProof({ ...proof, publicKey }, ctx).ok, publicKey.slice(0, 12)).toBe(false);
    }
  });

  it("rejects: a signature over a different challenge, context, or a replayed-after-expiry challenge", () => {
    const { key } = valid();
    const c1 = issueDeviceChallenge().challenge;
    const c2 = issueDeviceChallenge().challenge;
    const signedForC1 = signDeviceProof(key, c1, ctx);
    expect(verifyDeviceProof({ ...signedForC1, challenge: c2 }, ctx).ok).toBe(false);
    expect(verifyDeviceProof(signedForC1, "bind:user-2").ok).toBe(false);
    const expired = signDeviceProof(key, issueDeviceChallenge(Date.now() - 5 * 60_000).challenge, ctx);
    expect(verifyDeviceProof(expired, ctx)).toEqual({ ok: false, reason: "invalid_or_expired_challenge" });
  });

  it("treats public-key hex case-insensitively (same device, same fingerprint)", () => {
    const { key, proof } = valid();
    const upper = verifyDeviceProof({ ...proof, publicKey: proof.publicKey.toUpperCase() }, ctx);
    expect(upper.ok).toBe(true);
    if (upper.ok) expect(upper.fingerprint).toBe(deviceFingerprintOf(publicKeyHexFromPrivate(key)));
  });

  it("parseDeviceProof rejects non-object / wrongly-typed proof bodies", () => {
    for (const bad of ["x", 5, [], { publicKey: 1, challenge: "a", signature: "b" }, { publicKey: "a", challenge: null, signature: "b" }]) {
      expect(["invalid", null]).toContain(parseDeviceProof(bad as unknown));
    }
    expect(parseDeviceProof(undefined)).toBeNull();
  });
});

describe("Static guards on the client key code", () => {
  const read = (rel: string) => fs.readFileSync(path.join(__dirname, "../../../src/lib", rel), "utf8");

  it("the key is stored THIS_DEVICE_ONLY and never logged", () => {
    const code = read("deviceKey.ts").split(/\r?\n/).map(l => l.replace(/\/\/.*$/, "")).join("\n");
    expect(code).toContain("WHEN_UNLOCKED_THIS_DEVICE_ONLY");
    expect(code).not.toMatch(/console\.(log|info|debug|warn|error)\([^)]*(privateKey|private_key|DEVICE_PRIVATE_KEY)/);
    const core = read("deviceKeyCore.ts").split(/\r?\n/).map(l => l.replace(/\/\/.*$/, "")).join("\n");
    expect(core).not.toMatch(/console\./);
  });

  it("the key is not cleared by logout (clearSession) — logging out must not change which device this is", () => {
    const session = read("session.ts");
    expect(session).not.toMatch(/chiuba_device_private_key/);
  });

  it("the module does not claim hardware-backed protection", () => {
    for (const f of ["deviceKey.ts", "deviceKeyCore.ts"]) {
      const text = read(f);
      const claims = text.split(/\r?\n/).filter(l => /hardware[- ]backed|secure enclave|strongbox/i.test(l));
      for (const line of claims) expect(line, `${f}: ${line}`).toMatch(/not|no |never|needs|isn't|without|requested|verified|don't|do not/i);
    }
  });
});

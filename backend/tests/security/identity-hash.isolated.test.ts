import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  normaliseIdentifier, legacyIdentityHash, keyedIdentityHash, keyCheckValue, loadKeyring, identityHashes, candidateIdentityHashes, identityHashingReadiness, assertIdentityHashingReadyForProduction,
} from "../../src/lib/identityHash";

// Stage 3 Batch 5 (D-S3-01). SYNTHETIC ONLY: the numbers below are not real BVN/NIN values and the "keys" are fixed test constants that exist only in this file (never a real or production key).
const NUMBER = "22200000001", OTHER = "22200000002";
const KEY2 = Buffer.alloc(32, 0x11), KEY3 = Buffer.alloc(32, 0x22);
const env = (o: Record<string, string>) => o;
const E2 = env({ IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: KEY2.toString("hex") });

describe("normalisation and the legacy hash", () => {
  it("accepts exactly eleven digits (spaces and dashes removed) and nothing else", () => {
    expect(normaliseIdentifier("222 0000-0001")).toBe(NUMBER);
    for (const bad of ["", "2220000000", "222000000012", "2220000000a", null, undefined, 22200000001]) expect(normaliseIdentifier(bad as unknown)).toBeNull();
  });
  it("the legacy hash is exactly the unkeyed SHA-256 of the presented string (what every existing row holds)", () => {
    expect(legacyIdentityHash(NUMBER)).toBe(crypto.createHash("sha256").update(NUMBER).digest("hex"));
    expect(legacyIdentityHash(NUMBER)).toHaveLength(64);
  });
});

describe("keyed hashing", () => {
  it("is HMAC-SHA-256 of '<TYPE>:<digits>', deterministic, 64 hex characters, and different from the legacy hash", () => {
    const h = keyedIdentityHash(KEY2, "BVN", NUMBER);
    expect(h).toBe(crypto.createHmac("sha256", KEY2).update(`BVN:${NUMBER}`).digest("hex"));
    expect(h).toMatch(/^[0-9a-f]{64}$/); expect(h).toBe(keyedIdentityHash(KEY2, "BVN", NUMBER)); expect(h).not.toBe(legacyIdentityHash(NUMBER));
  });
  it("the identifier type is part of the input: the same digits as a BVN and as a NIN never collide", () => {
    expect(keyedIdentityHash(KEY2, "BVN", NUMBER)).not.toBe(keyedIdentityHash(KEY2, "NIN", NUMBER));
  });
  it("different numbers and different keys give different hashes", () => {
    expect(keyedIdentityHash(KEY2, "BVN", NUMBER)).not.toBe(keyedIdentityHash(KEY2, "BVN", OTHER));
    expect(keyedIdentityHash(KEY2, "BVN", NUMBER)).not.toBe(keyedIdentityHash(KEY3, "BVN", NUMBER));
  });
  it("golden set: fixed synthetic inputs give fixed outputs (guards against a normalisation or encoding change)", () => {
    expect(keyedIdentityHash(KEY2, "BVN", NUMBER)).toBe(crypto.createHmac("sha256", Buffer.alloc(32, 0x11)).update("BVN:22200000001").digest("hex"));
    expect(keyCheckValue(KEY2, 2)).toBe(crypto.createHmac("sha256", KEY2).update("chiuba-key-check-v2").digest("hex").slice(0, 16));
  });
});

describe("the key ring", () => {
  it("no configuration = key-less: only the legacy hash exists and behaviour is exactly the old behaviour", () => {
    const ring = loadKeyring({}); expect(ring.active).toBeNull(); expect(ring.problems).toEqual([]);
    const h = identityHashes("BVN", NUMBER, ring); expect(h.current).toBeNull(); expect(h.legacy).toBe(legacyIdentityHash(NUMBER));
  });
  it("an active key adds the keyed hash and its version; the legacy hash is still returned (dual lookup)", () => {
    const ring = loadKeyring(E2); const h = identityHashes("BVN", NUMBER, ring);
    expect(h.current).toEqual({ hash: keyedIdentityHash(KEY2, "BVN", NUMBER), version: 2 }); expect(h.legacy).toBe(legacyIdentityHash(NUMBER));
  });
  it("accepts a hex or base64 key of at least 32 bytes; rejects shorter keys without echoing them", () => {
    expect(loadKeyring({ ...E2, IDENTITY_HASH_PEPPER_V2: KEY2.toString("base64") }).active?.version).toBe(2);
    const short = loadKeyring({ IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: "abcd1234" });
    expect(short.active).toBeNull(); expect(short.problems.join(" ")).toContain("at least 32 bytes"); expect(JSON.stringify(short.problems)).not.toContain("abcd1234");
  });
  it("versions below 2 are reserved for the legacy hash; an active version with no key is a problem", () => {
    expect(loadKeyring({ IDENTITY_HASH_PEPPER_V1: KEY2.toString("hex") }).problems.join(" ")).toContain("reserved");
    expect(loadKeyring({ IDENTITY_HASH_ACTIVE_VERSION: "3", IDENTITY_HASH_PEPPER_V2: KEY2.toString("hex") }).problems.join(" ")).toContain("no valid key");
    expect(loadKeyring({ IDENTITY_HASH_ACTIVE_VERSION: "x", IDENTITY_HASH_PEPPER_V2: KEY2.toString("hex") }).problems.join(" ")).toContain("integer");
  });
  it("key check value: the right key passes, a wrong key is refused, and the problem text carries no key material", () => {
    const good = loadKeyring({ ...E2, IDENTITY_HASH_KCV_V2: keyCheckValue(KEY2, 2) }); expect(good.active?.version).toBe(2); expect(good.problems).toEqual([]);
    const wrong = loadKeyring({ ...E2, IDENTITY_HASH_KCV_V2: keyCheckValue(KEY3, 2) });
    expect(wrong.active).toBeNull(); expect(wrong.problems.join(" ")).toContain("key check value"); expect(JSON.stringify(wrong.problems)).not.toContain(KEY2.toString("hex"));
  });
  it("rotation: the candidate hashes include the legacy hash and one keyed hash per configured version, so old rows keep matching", () => {
    const ring = loadKeyring({ ...E2, IDENTITY_HASH_PEPPER_V3: KEY3.toString("hex"), IDENTITY_HASH_ACTIVE_VERSION: "3" });
    expect(ring.active?.version).toBe(3);
    const c = candidateIdentityHashes("BVN", NUMBER, ring);
    expect(c).toContain(legacyIdentityHash(NUMBER)); expect(c).toContain(keyedIdentityHash(KEY2, "BVN", NUMBER)); expect(c).toContain(keyedIdentityHash(KEY3, "BVN", NUMBER)); expect(c).toHaveLength(3);
  });
  it("a number that is not eleven digits never gets a keyed hash (the legacy hash is still computed for the legacy path)", () => {
    const h = identityHashes("BVN", "123", loadKeyring(E2)); expect(h.current).toBeNull(); expect(h.legacy).toBe(legacyIdentityHash("123"));
  });
});

describe("production readiness (prepared, not wired into boot)", () => {
  it("without a key production is NOT ready; with a valid active key it is", () => {
    expect(identityHashingReadiness({}).ready).toBe(false); expect(() => assertIdentityHashingReadyForProduction({})).toThrow(/not ready/);
    expect(identityHashingReadiness(E2)).toEqual({ ready: true, keyed: true, problems: [] }); expect(() => assertIdentityHashingReadyForProduction(E2)).not.toThrow();
  });
  it("the error never contains a key", () => {
    try { assertIdentityHashingReadyForProduction({ IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: "short-secret-value" }); } catch (e) { expect((e as Error).message).not.toContain("short-secret-value"); }
  });
});

describe("source guards: the hash is computed and written in one place only", () => {
  const SRC = path.join(__dirname, "..", "..", "src");
  const all: Array<{ rel: string; text: string }> = [];
  (function walk(d: string) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts")) all.push({ rel: path.relative(SRC, p).split(path.sep).join("/"), text: fs.readFileSync(p, "utf8") }); } })(SRC);
  const code = (t: string) => t.split(/\r?\n/).filter(l => !l.trim().startsWith("//") && !l.trim().startsWith("*")).join("\n");
  it("no route or library writes profiles.bvn_hash / nin_hash directly (only the database functions do)", () => {
    const bad = all.filter(f => /from\("profiles"\)\s*\.(update|upsert|insert)\([^)]*\b(bvn_hash|nin_hash)\b/.test(code(f.text)) || /\[col\]:\s*p\.valueHash/.test(code(f.text))).map(f => f.rel);
    expect(bad).toEqual([]);
  });
  it("the identity hash is derived only in lib/identityHash.ts (no other SHA-256 of a presented BVN/NIN)", () => {
    const bad = all.filter(f => f.rel !== "lib/identityHash.ts" && /createHash\("sha256"\)\.update\((value|number)\)/.test(code(f.text))).map(f => f.rel);
    expect(bad).toEqual([]);
  });
  it("the evidence writer calls the database function and carries no direct profile write", () => {
    const k = code(all.find(f => f.rel === "lib/kycDecision.ts")!.text);
    expect(k).toContain('rpc("record_identity_evidence"'); expect(k).not.toMatch(/from\("profiles"\)\.update/);
  });
});

describe("no unsafe downgrade", () => {
  it("a misconfigured key ring REFUSES (it never falls back to the legacy hash)", () => {
    const ring = loadKeyring({ IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: "too-short" });
    expect(() => identityHashes("BVN", NUMBER, ring)).toThrow(/not configured safely/);
    expect(() => candidateIdentityHashes("BVN", NUMBER, ring)).toThrow(/not configured safely/);
  });
  it("a deployment that requires keyed hashing and has no active key REFUSES; one that does not require it keeps today's behaviour", () => {
    const empty = loadKeyring({});
    expect(() => identityHashes("BVN", NUMBER, empty, { IDENTITY_HASH_REQUIRE_KEYED: "true" })).toThrow(/required/);
    expect(identityHashes("BVN", NUMBER, empty, {}).current).toBeNull();
    expect(identityHashes("BVN", NUMBER, loadKeyring(E2), { IDENTITY_HASH_REQUIRE_KEYED: "true" }).current?.version).toBe(2);
  });
  it("the refusal text carries no key material", () => {
    try { identityHashes("BVN", NUMBER, loadKeyring({ IDENTITY_HASH_ACTIVE_VERSION: "2", IDENTITY_HASH_PEPPER_V2: "secret-looking-value" })); } catch (e) { expect((e as Error).message).not.toContain("secret-looking-value"); }
  });
});

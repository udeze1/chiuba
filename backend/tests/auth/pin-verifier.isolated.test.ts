import { describe, it, expect } from "vitest";
import { hashPin, verifyPin, loadPeppers, pepperProblem, dummyVerify, isValidPinFormat } from "../../src/lib/pinVerifier";

// The server-side PIN verifier: scrypt over HMAC(pepper, PIN) with a random salt. Pure functions, no database. SIMULATED on this machine only; the cost setting must be re-tuned on
// the production hardware (see docs/launch/ONBOARDING_STAGE_LEDGER.md).
const hex = (n: string) => n.repeat(32);
const env = (o: Record<string, string> = {}) => ({ PIN_PEPPER_V1: hex("ab"), PIN_PEPPER_CURRENT: "1", PIN_SCRYPT_LOG2N: "14", ...o });
const withEnv = async <T>(o: Record<string, string>, fn: () => Promise<T>) => { const old = { ...process.env }; Object.assign(process.env, o); try { return await fn(); } finally { for (const k of Object.keys(o)) { if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]; } } };

describe("pin format", () => {
  it("accepts exactly four digits", () => { expect(["1234", "0000"].every(isValidPinFormat)).toBe(true); expect(["123", "12345", "12a4", "", " 123", 1234, null, undefined].some(isValidPinFormat)).toBe(false); });
});

describe("hash and verify", () => {
  it("the right PIN verifies, a wrong one does not, and the record never contains the PIN", async () => {
    const peppers = loadPeppers(env())!;
    await withEnv({ PIN_SCRYPT_LOG2N: "14" }, async () => {
      const { verifier, pepperVersion } = await hashPin("4821", peppers);
      expect(verifier).toMatch(/^scrypt\$16384\$8\$1\$[A-Za-z0-9+/=]+\$[A-Za-z0-9+/=]+$/); expect(verifier).not.toContain("4821");
      expect((await verifyPin("4821", verifier, pepperVersion, peppers)).ok).toBe(true);
      expect((await verifyPin("4822", verifier, pepperVersion, peppers)).ok).toBe(false);
      expect((await verifyPin("48211", verifier, pepperVersion, peppers)).ok).toBe(false);
    });
  });
  it("every hash is salted: the same PIN twice gives different records", async () => {
    const peppers = loadPeppers(env())!;
    await withEnv({ PIN_SCRYPT_LOG2N: "14" }, async () => { const a = await hashPin("1111", peppers), b = await hashPin("1111", peppers); expect(a.verifier).not.toBe(b.verifier); });
  });
  it("a different pepper cannot verify the PIN (a stolen database alone is not enough)", async () => {
    await withEnv({ PIN_SCRYPT_LOG2N: "14" }, async () => {
      const { verifier } = await hashPin("1357", loadPeppers(env())!);
      const other = loadPeppers(env({ PIN_PEPPER_V1: hex("cd") }))!;
      expect((await verifyPin("1357", verifier, 1, other)).ok).toBe(false);
    });
  });
  it("tampered, truncated or unsupported records fail closed and never throw", async () => {
    const peppers = loadPeppers(env())!;
    await withEnv({ PIN_SCRYPT_LOG2N: "14" }, async () => {
      const { verifier } = await hashPin("2468", peppers);
      const parts = verifier.split("$");
      const bad = [
        "", "garbage", verifier.slice(0, -6), ["scrypt", "1024", "8", "1", parts[4], parts[5]].join("$"),   // cost below the allowed floor
        ["scrypt", "16384", "9", "1", parts[4], parts[5]].join("$"), ["scrypt", "16385", "8", "1", parts[4], parts[5]].join("$"),
        ["scrypt", "16384", "8", "1", "AAAA", parts[5]].join("$"), ["argon", ...parts.slice(1)].join("$"),
      ];
      for (const v of bad) expect((await verifyPin("2468", v, 1, peppers)).ok).toBe(false);
    });
  });
});

describe("versioned pepper: rotation and recovery", () => {
  it("a record made under V1 still verifies after V2 becomes current, and is flagged for a silent re-hash", async () => {
    await withEnv({ PIN_SCRYPT_LOG2N: "14" }, async () => {
      const v1 = loadPeppers(env())!; const old = await hashPin("9090", v1);
      const both = loadPeppers(env({ PIN_PEPPER_V2: hex("ef"), PIN_PEPPER_CURRENT: "2" }))!;
      const res = await verifyPin("9090", old.verifier, old.pepperVersion, both); expect(res).toEqual({ ok: true, needsRehash: true });
      const fresh = await hashPin("9090", both); expect(fresh.pepperVersion).toBe(2);
      expect(await verifyPin("9090", fresh.verifier, 2, both)).toEqual({ ok: true, needsRehash: false });
    });
  });
  it("if the old pepper is removed too early those PINs cannot verify (fail closed); recovery is the normal PIN reset by phone code", async () => {
    await withEnv({ PIN_SCRYPT_LOG2N: "14" }, async () => {
      const old = await hashPin("9090", loadPeppers(env())!);
      const onlyV2 = loadPeppers({ PIN_PEPPER_V2: hex("ef"), PIN_PEPPER_CURRENT: "2" })!;
      expect((await verifyPin("9090", old.verifier, 1, onlyV2)).ok).toBe(false);
    });
  });
  it("a changed cost setting also flags a re-hash", async () => {
    const peppers = loadPeppers(env())!; let rec = { verifier: "", v: 1 };
    await withEnv({ PIN_SCRYPT_LOG2N: "14" }, async () => { const h = await hashPin("3141", peppers); rec = { verifier: h.verifier, v: h.pepperVersion }; });
    await withEnv({ PIN_SCRYPT_LOG2N: "15" }, async () => { expect((await verifyPin("3141", rec.verifier, rec.v, peppers)).needsRehash).toBe(true); });
  });
});

describe("pepper configuration fails closed", () => {
  it("no pepper, no current version, a missing current secret, or a short secret are all unusable", () => {
    expect(loadPeppers({})).toBeNull(); expect(pepperProblem({})).toMatch(/no PIN_PEPPER/);
    expect(loadPeppers({ PIN_PEPPER_V1: hex("ab") })).toBeNull(); expect(pepperProblem({ PIN_PEPPER_V1: hex("ab") })).toMatch(/PIN_PEPPER_CURRENT/);
    expect(pepperProblem({ PIN_PEPPER_V1: hex("ab"), PIN_PEPPER_CURRENT: "2" })).toMatch(/V2 is not set/);
    expect(loadPeppers({ PIN_PEPPER_V1: "abcd", PIN_PEPPER_CURRENT: "1" })).toBeNull(); expect(pepperProblem({ PIN_PEPPER_V1: "abcd", PIN_PEPPER_CURRENT: "1" })).toMatch(/at least 32/);
    expect(pepperProblem(env())).toBeNull();
  });
  it("base64 secrets of 32+ bytes are accepted", () => { expect(loadPeppers({ PIN_PEPPER_V1: Buffer.alloc(32, 7).toString("base64"), PIN_PEPPER_CURRENT: "1" })).not.toBeNull(); });
});

describe("timing and cost", () => {
  it("an unenrolled account costs about the same as a real check (dummyVerify), and the benchmark at the default cost is recorded", async () => {
    const peppers = loadPeppers(env())!;
    await withEnv({ PIN_SCRYPT_LOG2N: "16" }, async () => {
      const h = await hashPin("5555", peppers);
      const t0 = performance.now(); await verifyPin("5555", h.verifier, 1, peppers); const real = performance.now() - t0;
      const t1 = performance.now(); await dummyVerify("5555", peppers); const dummy = performance.now() - t1;
      console.log(`[BENCH] scrypt N=2^16 r=8 p=1: real check ${real.toFixed(0)} ms, dummy ${dummy.toFixed(0)} ms (this development PC only)`);
      expect(dummy / real).toBeGreaterThan(0.4); expect(dummy / real).toBeLessThan(2.5); expect(real).toBeLessThan(5000);
    });
  });
});

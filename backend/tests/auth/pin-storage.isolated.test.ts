import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";
// The REAL app modules (src/lib/pinHash.ts, pinLockout.ts, onboardingDecision.ts). SIMULATED: they run in Node, not on a phone, so timings below are for the maths only.
import { createPinRecord, checkPinRecord, isPinRecord, pinOwnerMatches, PIN_KDF_ITERATIONS } from "../../../src/lib/pinHash";
import { parsePinLock, serializePinLock, pinLockState, afterWrongPin, effectiveNow, PIN_MAX_ATTEMPTS, PIN_LOCK_MAX_MS, PIN_LOCK_BASE_MS } from "../../../src/lib/pinLockout";
import { applyPinReset, decideResume, type OnboardingStatus } from "../../../src/lib/onboardingDecision";

const rand = (n: number) => new Uint8Array(crypto.randomBytes(n));
const FAST = 1_000;                                                    // few iterations keep the suite quick; the real setting is asserted separately

describe("local PIN record: salted PBKDF2, standard library, upgradeable", () => {
  it("the stored record never contains the PIN and has the documented format", async () => {
    const r = await createPinRecord("1234", rand, FAST);
    expect(r).toMatch(/^pbkdf2-sha256\$1000\$[0-9a-f]{32}\$[0-9a-f]{64}$/); expect(r).not.toContain("1234"); expect(isPinRecord(r)).toBe(true);
  });
  it("the same PIN gets a different record every time (random salt): no shared lookup table works", async () => {
    const a = await createPinRecord("1234", rand, FAST), b = await createPinRecord("1234", rand, FAST); expect(a).not.toBe(b);
    expect((await checkPinRecord("1234", a, rand, FAST)).ok).toBe(true); expect((await checkPinRecord("1234", b, rand, FAST)).ok).toBe(true);
  });
  it("right PIN passes, wrong PINs fail (all 9,999 other four-digit PINs would fail)", async () => {
    const r = await createPinRecord("4821", rand, FAST);
    expect((await checkPinRecord("4821", r, rand, FAST)).ok).toBe(true);
    for (const wrong of ["4822", "0000", "9999", "482", "48210", "", "4821 ", "abcd"]) expect((await checkPinRecord(wrong, r, rand, FAST)).ok, wrong).toBe(false);
  });
  it("matches an independent PBKDF2 computation (it is the standard algorithm, not a home-made one)", async () => {
    const r = await createPinRecord("1234", rand, 2_000); const [, c, saltHex, hashHex] = r.split("$");
    const expected = crypto.pbkdf2Sync("1234", Buffer.from(saltHex, "hex"), Number(c), 32, "sha256").toString("hex"); expect(hashHex).toBe(expected);
  });
  it("the shipped work factor is the documented one and is stored with each record", async () => {
    expect(PIN_KDF_ITERATIONS).toBe(20_000); const t0 = Date.now(); const r = await createPinRecord("1234", rand); const ms = Date.now() - t0; expect(r.split("$")[1]).toBe("20000");
    console.log(`[info] PBKDF2 x${PIN_KDF_ITERATIONS} took ${ms} ms in Node (a phone is slower; the async version yields so the screen stays responsive)`);
  });
  it("the OLD bare SHA-256 record is still accepted, and the right PIN replaces it with a stronger record", async () => {
    const legacy = bytesToHex(sha256(utf8ToBytes("1234")));
    const ok = await checkPinRecord("1234", legacy, rand, FAST); expect(ok.ok).toBe(true); expect(ok.upgradedRecord).toMatch(/^pbkdf2-sha256\$1000\$/);
    expect((await checkPinRecord("1234", ok.upgradedRecord!, rand, FAST)).ok).toBe(true); expect((await checkPinRecord("1234", ok.upgradedRecord!, rand, FAST)).upgradedRecord).toBeUndefined();
    const bad = await checkPinRecord("1235", legacy, rand, FAST); expect(bad.ok).toBe(false); expect(bad.upgradedRecord).toBeUndefined();
  });
  it("a record made with fewer iterations is upgraded when the right PIN is entered (the work factor can be raised later)", async () => {
    const weak = await createPinRecord("1234", rand, 100); const r = await checkPinRecord("1234", weak, rand, FAST);
    expect(r.ok).toBe(true); expect(r.upgradedRecord).toMatch(/\$1000\$/);
  });
  it("junk or tampered records never match and never throw", async () => {
    const good = await createPinRecord("1234", rand, FAST); const [p, c, s, h] = good.split("$");
    for (const rec of [null, "", "garbage", "1234", "pbkdf2-sha256$x$y$z", `${p}$${c}$${s}`, `${p}$0$${s}$${h}`, `${p}$-5$${s}$${h}`, `${p}$99999999999$${s}$${h}`, `${p}$${c}$${s.slice(2)}$${h}`, `${p}$${c}$${s}$${h.slice(2)}`, `md5$${c}$${s}$${h}`, `${p}$${c}$${s}$${"z".repeat(64)}`])
      expect((await checkPinRecord("1234", rec, rand, FAST)).ok, String(rec)).toBe(false);
    expect((await checkPinRecord("1234", `${p}$${c}$${s}$${h.slice(0, -1)}${h.endsWith("0") ? "1" : "0"}`, rand, FAST)).ok).toBe(false);          // one flipped hash digit
    expect(isPinRecord("garbage")).toBe(false); expect(isPinRecord(null)).toBe(false);
  });
  it("a PIN belongs to the account that chose it: no owner, or another owner, is not a match", () => {
    expect(pinOwnerMatches("u1", "u1")).toBe(true); expect(pinOwnerMatches("u1", "u2")).toBe(false); expect(pinOwnerMatches(null, "u1")).toBe(false);
  });
});

describe("wrong-PIN lockout: survives restarts, doubles, cannot be undone by the clock going backwards", () => {
  const t0 = 1_800_000_000_000;
  const fail = (s: ReturnType<typeof parsePinLock>, now: number, n = 1) => { let x = s; for (let i = 0; i < n; i++) x = afterWrongPin(x, now); return x; };
  it("4 wrong tries do not lock; the 5th locks for a minute; the next round doubles; capped at 15 minutes", () => {
    let s = parsePinLock(null);
    s = fail(s, t0, 4); expect(pinLockState(s, t0)).toMatchObject({ lockedUntil: null, attemptsLeft: 1 });
    s = fail(s, t0); expect(pinLockState(s, t0)).toMatchObject({ lockedUntil: t0 + PIN_LOCK_BASE_MS, attemptsLeft: 0 });
    expect(pinLockState(s, t0 + PIN_LOCK_BASE_MS + 1).lockedUntil).toBeNull();
    s = fail(s, t0 + 61_000, 5); expect(s.lockedUntil).toBe(t0 + 61_000 + 2 * PIN_LOCK_BASE_MS);
    s = fail(s, t0 + 200_000, 5 * 10); expect(s.lockedUntil - effectiveNow(t0 + 200_000, s)).toBeLessThanOrEqual(PIN_LOCK_MAX_MS);
  });
  it("closing and reopening the app (serialise, parse) keeps the count and the lock", () => {
    const s = fail(parsePinLock(null), t0, PIN_MAX_ATTEMPTS); const restored = parsePinLock(serializePinLock(s));
    expect(restored).toEqual(s); expect(pinLockState(restored, t0 + 1_000).attemptsLeft).toBe(0);
  });
  it("the previous two-field format still parses, and junk or negative values become zero", () => {
    expect(parsePinLock("7|123")).toEqual({ failures: 7, lockedUntil: 123, lastSeen: 0 }); expect(parsePinLock("x|-4|nope")).toEqual({ failures: 0, lockedUntil: 0, lastSeen: 0 }); expect(parsePinLock("")).toEqual({ failures: 0, lockedUntil: 0, lastSeen: 0 });
  });
  it("setting the phone's clock BACK does not release a lock; it simply holds the lock until real time passes the unlock moment", () => {
    const s = fail(parsePinLock(null), t0, PIN_MAX_ATTEMPTS);                    // locked until t0 + 60 s, last seen t0
    const rolledBack = t0 - 3_600_000; expect(pinLockState(s, rolledBack).lockedUntil).toBe(t0 + PIN_LOCK_BASE_MS);
    expect(pinLockState(s, t0 + 59_000).lockedUntil).not.toBeNull(); expect(pinLockState(s, t0 + 61_000).lockedUntil).toBeNull();
  });
  it("a wrong try made while the clock is rolled back is counted from the last real moment, not the fake one", () => {
    const s = fail(parsePinLock(null), t0, 4); const next = afterWrongPin(s, t0 - 10_000_000);
    expect(next.lastSeen).toBe(t0); expect(next.lockedUntil).toBe(t0 + PIN_LOCK_BASE_MS);
  });
  it("KNOWN LIMIT (documented): moving the clock FORWARD past the unlock time can end a lock early; a phone has no trustworthy clock", () => {
    const s = fail(parsePinLock(null), t0, PIN_MAX_ATTEMPTS); expect(pinLockState(s, t0 + 10_000_000).lockedUntil).toBeNull();
  });
});

describe("forgotten PIN: authorised only by a fresh phone code, and never by anything that survives a restart", () => {
  const status: OnboardingStatus = { stage: "complete", phone: "+2348031230009", identityVerified: true, livenessVerified: true, pinSet: true };
  const ready = decideResume({ session: { phone: status.phone! }, status, sessionRejected: false, local: { livenessFlag: true, hasPin: true } });
  it("right after a phone code, a reset turns 'ready' into create-PIN; without a reset it stays ready", () => {
    expect(ready).toEqual({ kind: "ready" });
    expect(applyPinReset(ready, true, "+2348031230009")).toEqual({ kind: "step", route: "CreatePin", phone: "+2348031230009" });
    expect(applyPinReset(ready, false, "+2348031230009")).toEqual({ kind: "ready" });
  });
  it("a reset never overrides an earlier outstanding step (identity/liveness still come first)", () => {
    const outstanding = decideResume({ session: { phone: "+2348031230009" }, status: { ...status, stage: "identity" }, sessionRejected: false, local: { livenessFlag: false, hasPin: true } });
    expect(applyPinReset(outstanding, true, "+2348031230009")).toEqual(outstanding);
    expect(applyPinReset({ kind: "signed_out" }, true, "x")).toEqual({ kind: "signed_out" });
  });
  const ROOT = path.join(__dirname, "..", "..", "..");
  const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
  it("the reset intent exists only in navigation state: the app never saves it, so closing the app cancels it and the old PIN keeps working", () => {
    const session = read("src", "lib", "session.ts");
    expect(session).not.toMatch(/PIN_RESET|pin_reset|pinReset/);                                    // no storage key or flag for it
    expect(read("src", "screens", "onboarding", "useLoginActions.ts")).toMatch(/purpose: "pin_reset"/);
  });
  it("the launch path can never start a reset: only nextStep (run right after a phone code is accepted) passes one", () => {
    expect(read("src", "context", "AuthProvider.tsx")).not.toMatch(/pinReset|applyPinReset/);
    expect(read("src", "lib", "nextStep.ts")).toContain("applyPinReset"); expect(read("src", "screens", "onboarding", "VerifyNumberScreen.tsx")).toMatch(/pinReset: purpose === "pin_reset"/);
    expect(read("src", "screens", "onboarding", "GetStartedScreen.tsx")).toMatch(/purpose: route\.params\?\.purpose/);
  });
  it("create-PIN in reset mode calls /auth/pin/reset (alerts the owner), and the new PIN replaces the old record and clears the old wrong-PIN counter only when saved", () => {
    const create = read("src", "screens", "onboarding", "CreatePinScreen.tsx"); expect(create).toMatch(/"\/auth\/pin\/reset"[\s\S]*"\/auth\/set-pin"/);
    const sess = read("src", "lib", "session.ts"); const save = sess.slice(sess.indexOf("export async function savePinHash"), sess.indexOf("export async function verifyPin"));
    expect(save).toContain("items.write(PIN_HASH_KEY"); expect(save).toContain("items.remove(PIN_FAILURES_KEY)");
  });
});

describe("session expiry keeps the PIN; leaving the account removes it", () => {
  const ROOT = path.join(__dirname, "..", "..", "..");
  const read = (...p: string[]) => fs.readFileSync(path.join(ROOT, ...p), "utf8");
  it("a session that cannot be refreshed, or is rejected at launch, drops the tokens but keeps this phone's PIN and device key", () => {
    expect(read("src", "lib", "apiClient.ts")).toContain("clearSessionKeepingPin"); expect(read("src", "context", "AuthProvider.tsx")).toContain("clearSessionKeepingPin");
    const sess = read("src", "lib", "session.ts"); const keep = sess.slice(sess.indexOf("export async function clearSessionKeepingPin"), sess.indexOf("export async function saveDisplayName"));
    expect(keep).toContain("ACCESS_TOKEN_KEY"); expect(keep).toContain("REFRESH_TOKEN_KEY"); expect(keep).not.toContain("PIN_HASH_KEY"); expect(keep).not.toContain("PIN_OWNER_KEY"); expect(keep).not.toContain("PIN_FAILURES_KEY");
  });
  it("sign-out, account switch and device replacement still remove everything including the PIN (clearSession)", () => {
    const sess = read("src", "lib", "session.ts"); const full = sess.slice(sess.indexOf("export async function clearSession()"), sess.indexOf("export async function clearSessionKeepingPin"));
    for (const k of ["PIN_HASH_KEY", "PIN_OWNER_KEY", "PIN_FAILURES_KEY", "ACCESS_TOKEN_KEY"]) expect(full, k).toContain(k);
    expect(read("src", "screens", "onboarding", "LoginScreen.tsx")).toContain("clearSession");            // "this account is active on another phone" path
  });
  it("after a code on the same phone and account the PIN is reused; a different account on the same phone chooses its own", () => {
    const sess: OnboardingStatus = { stage: "complete", phone: "+2348031230009", identityVerified: true, livenessVerified: true, pinSet: true };
    const same = decideResume({ session: { phone: sess.phone! }, status: sess, sessionRejected: false, local: { livenessFlag: true, hasPin: pinOwnerMatches("u1", "u1") } });
    const other = decideResume({ session: { phone: sess.phone! }, status: sess, sessionRejected: false, local: { livenessFlag: true, hasPin: pinOwnerMatches("u1", "u2") } });
    expect(same).toEqual({ kind: "ready" }); expect(other).toMatchObject({ kind: "step", route: "CreatePin" });
  });
  it("no PIN-derived server password code remains in the app", () => {
    for (const f of [["src", "lib", "session.ts"], ["src", "screens", "account", "ChangePhoneScreen.tsx"], ["src", "screens", "account", "ChangePinScreen.tsx"], ["src", "screens", "onboarding", "CreatePinScreen.tsx"]]) expect(read(...f), f.join("/")).not.toContain("derivePassword");
  });
});

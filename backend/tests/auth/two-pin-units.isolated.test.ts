import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import { loginPinWindows, weakPinReason, isAcceptableNewLoginPin, isAcceptableNewTransactionPin, isLoginPinShape, isTransactionPinShape, transactionPinConflictsWithLoginPin } from "../../src/lib/pinPolicy";
import { canonicalPayment, paymentHash, signingMessage, verifyBiometricSignature, isP256PublicKey } from "../../src/lib/transactionAuth";
import { pointToSpkiBase64, base64ToBytes } from "../../../src/lib/p256Spki";

describe("PIN policy (pure rules)", () => {
  it("a NEW Login PIN is exactly 6 digits; a NEW Transaction PIN is exactly 4; existing Login PINs may be 4 or 6", () => {
    expect(isAcceptableNewLoginPin("482915")).toBe(true); expect(isAcceptableNewLoginPin("4829")).toBe(false); expect(isAcceptableNewLoginPin("4829150")).toBe(false);
    expect(isAcceptableNewTransactionPin("3917")).toBe(true); expect(isAcceptableNewTransactionPin("482915")).toBe(false);
    expect([isLoginPinShape("1234"), isLoginPinShape("123456"), isLoginPinShape("12345"), isLoginPinShape("12a456"), isLoginPinShape(123456 as never)]).toEqual([true, true, false, false, false]);
    expect([isTransactionPinShape("1234"), isTransactionPinShape("123456")]).toEqual([true, false]);
  });
  it("weak PINs are refused in both lengths: repeats, straight runs (up or down), repeating patterns, common and year-like ones", () => {
    for (const w of ["1111", "0000", "1234", "4321", "9876", "1212", "2580", "1990", "2024", "111111", "123456", "654321", "121212", "123123", "112233", "159753"]) expect(weakPinReason(w), w).not.toBeNull();
    for (const ok of ["3917", "7351", "4827", "482915", "739150", "864315"]) expect(weakPinReason(ok), ok).toBeNull();
  });
  it("a Transaction PIN may not equal, start, or end the Login PIN (6-digit) nor equal a legacy 4-digit Login PIN", () => {
    expect(transactionPinConflictsWithLoginPin("4829", "482915")).toBe(true);
    expect(transactionPinConflictsWithLoginPin("2915", "482915")).toBe(true);
    expect(transactionPinConflictsWithLoginPin("7351", "7351")).toBe(true);
    expect(transactionPinConflictsWithLoginPin("8291", "482915")).toBe(true);           // the MIDDLE four digits too: every contiguous portion
    expect(transactionPinConflictsWithLoginPin("3917", "482915")).toBe(false);
    expect(transactionPinConflictsWithLoginPin("4828", "482915")).toBe(false);          // one digit different
    expect(transactionPinConflictsWithLoginPin("9148", "482915")).toBe(false);          // same digits, different order
    expect(loginPinWindows("482915")).toEqual(["4829", "8291", "2915"]);
    expect(loginPinWindows("7351")).toEqual(["7351"]);
    for (const w of loginPinWindows("739150")) expect(transactionPinConflictsWithLoginPin(w, "739150")).toBe(true);
  });
});

describe("payment binding (pure)", () => {
  const ctx = { userId: "u1", sessionId: "s1", deviceId: "d1", idempotencyKey: "key-12345678" };
  const base = { amount: 5000, recipientAccountNumber: "0123456789", description: "rent" };
  it("the hash changes with the amount, the payee, the idempotency key, the customer, the session and the device, and not with free-text fields", () => {
    const h = (details: unknown, c = ctx) => paymentHash(canonicalPayment("transfer", details)!, c);
    const ref = h(base);
    expect(h({ ...base, description: "something else" })).toBe(ref);
    for (const alt of [h({ ...base, amount: 5001 }), h({ ...base, recipientAccountNumber: "0123456788" }), h(base, { ...ctx, idempotencyKey: "key-87654321" }), h(base, { ...ctx, userId: "u2" }), h(base, { ...ctx, sessionId: "s2" }), h(base, { ...ctx, deviceId: "d2" })])
      expect(alt).not.toBe(ref);
    expect(ref).toMatch(/^[0-9a-f]{64}$/);
  });
  it("the purpose is part of the hash and each purpose demands its own payee fields; unusable payments are rejected", () => {
    expect(canonicalPayment("transfer", { amount: 100 })).toBeNull();
    expect(canonicalPayment("transfer", { amount: 0, recipientAccountNumber: "1" })).toBeNull();
    expect(canonicalPayment("transfer", { amount: -5, recipientAccountNumber: "1" })).toBeNull();
    expect(canonicalPayment("transfer", { amount: "abc", recipientAccountNumber: "1" })).toBeNull();
    expect(canonicalPayment("group_contribution", { amount: 100, groupId: "g" })).toBeNull();
    expect(canonicalPayment("transfer", null)).toBeNull();
    expect(canonicalPayment("airtime", { amount: "300", phone: "0801", network: "MTN" })?.amount).toBe("300.00");     // a numeric string binds like the number
    const a = canonicalPayment("airtime", { amount: 300, phone: "0801", network: "MTN" })!, d = canonicalPayment("data", { amount: 300, phone: "0801", network: "MTN", planCode: "x" })!;
    expect(paymentHash(a, ctx)).not.toBe(paymentHash({ ...a, purpose: "data" }, ctx));
    expect(d.fields).toHaveProperty("planCode");
  });
});

describe("biometric proof (pure ECDSA P-256 verification, the same code the server runs)", () => {
  const kp = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const spki = kp.publicKey.export({ type: "spki", format: "der" }).toString("base64");
  const sign = (msg: Buffer, key = kp.privateKey) => crypto.sign("sha256", msg, key).toString("base64");
  it("verifies a DER signature over the signing message; refuses another message, another key, tampering and garbage", () => {
    const msg = signingMessage("challenge-A", "a".repeat(64)); const sig = sign(msg);
    expect(verifyBiometricSignature(spki, msg, sig)).toBe(true);
    expect(verifyBiometricSignature(spki, signingMessage("challenge-B", "a".repeat(64)), sig)).toBe(false);          // another challenge
    expect(verifyBiometricSignature(spki, signingMessage("challenge-A", "b".repeat(64)), sig)).toBe(false);          // another payment hash
    const other = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
    expect(verifyBiometricSignature(spki, msg, sign(msg, other.privateKey))).toBe(false);
    const bytes = Buffer.from(sig, "base64"); bytes[bytes.length - 1] ^= 1;
    expect(verifyBiometricSignature(spki, msg, bytes.toString("base64"))).toBe(false);
    expect(verifyBiometricSignature(spki, msg, "AAAA")).toBe(false); expect(verifyBiometricSignature("not-a-key", msg, sig)).toBe(false);
  });
  it("only a P-256 public key is accepted for registration", () => {
    expect(isP256PublicKey(spki)).toBe(true);
    const p384 = crypto.generateKeyPairSync("ec", { namedCurve: "P-384" }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
    const rsa = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
    expect([isP256PublicKey(p384), isP256PublicKey(rsa), isP256PublicKey("AAAA"), isP256PublicKey("")]).toEqual([false, false, false, false]);
  });
  it("the phone-side conversion: a raw X9.63 point (what expo-secure-enclave returns) becomes exactly the SubjectPublicKeyInfo the server stores, and signatures verify against it", () => {
    const jwk = kp.publicKey.export({ format: "jwk" }) as { x: string; y: string };
    const point = Buffer.concat([Buffer.from([0x04]), Buffer.from(jwk.x, "base64url"), Buffer.from(jwk.y, "base64url")]);
    expect(point.length).toBe(65);
    const wrapped = pointToSpkiBase64(point.toString("base64"));
    expect(wrapped).toBe(spki);                                                          // byte-for-byte what Node exports
    expect(isP256PublicKey(wrapped)).toBe(true);
    const msg = signingMessage("c", "d".repeat(64)); expect(verifyBiometricSignature(wrapped, msg, sign(msg))).toBe(true);
    expect(base64ToBytes(wrapped).length).toBe(91);
    expect(() => pointToSpkiBase64(Buffer.from([0x02, ...Array(64).fill(1)]).toString("base64"))).toThrow();       // compressed / wrong format
    expect(() => pointToSpkiBase64(Buffer.alloc(64).toString("base64"))).toThrow();
  });
});

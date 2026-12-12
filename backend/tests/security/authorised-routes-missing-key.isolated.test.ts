import { describe, it, expect, vi, beforeEach } from "vitest";

// LR-057 / OW-77 (Day 12): the EXISTING protection on the six payment-authorised routes, proved directly. The per-payment authorisation gate (requireTransactionAuthorisation) refuses a request
// whose idempotencyKey is not a string BEFORE any database call or any route logic. Isolated: every dependency is mocked, nothing reaches a database or the network.
// Day 15: the gate now applies the shared STRICT key rule, so the Day 12 case that documented the empty-string gap (OW-83) is inverted below into the required behaviour.
vi.mock("../../src/lib/supabase", () => ({ supabase: {} }));
const getBoundDevice = vi.fn(); const sessionIdOf = vi.fn(); const consumeAuthorisationDetailed = vi.fn();
vi.mock("../../src/lib/deviceBinding", () => ({ getBoundDevice: (...a: unknown[]) => getBoundDevice(...a) }));
vi.mock("../../src/lib/pinService", () => ({ sessionIdOf: (...a: unknown[]) => sessionIdOf(...a) }));
vi.mock("../../src/lib/transactionAuth", async (orig) => ({ ...(await orig<typeof import("../../src/lib/transactionAuth")>()), consumeAuthorisationDetailed: (...a: unknown[]) => consumeAuthorisationDetailed(...a) }));
import { requireTransactionAuthorisation, TRANSACTION_AUTH_HEADER } from "../../src/middleware/requireTransactionAuthorisation";
import { AUTH_PURPOSES, canonicalPayment, paymentHash } from "../../src/lib/transactionAuth";
import { resolveIdempotencyKey } from "../../src/lib/idempotency";

const VALID: Record<string, Record<string, unknown>> = {
  transfer: { amount: 100, recipientAccountNumber: "1234567890" },
  withdraw: { amount: 100, bankCode: "058", bankAccountNumber: "0123456789" },
  airtime: { amount: 100, phone: "08012345678", network: "MTN" },
  data: { amount: 100, phone: "08012345678", planCode: "P1", network: "MTN" },
  bill: { amount: 100, billType: "electricity", customerId: "12345" },
  airtime_schedule: { amount: 100, phone: "08012345678", network: "MTN", scheduledFor: "2030-01-01T10:00:00.000Z" },
};
const mkRes = () => { const r: any = { statusCode: 0, body: null, locals: {} }; r.status = (c: number) => { r.statusCode = c; return r; }; r.json = (b: unknown) => { r.body = b; return r; }; return r; };
const mkReq = (body: unknown, withAuth = true) => ({ header: (n: string) => (n === TRANSACTION_AUTH_HEADER && withAuth ? "auth-id-1" : undefined), body, userId: "user-1", headers: { authorization: "Bearer test" } }) as any;
const run = async (purpose: string, body: unknown, withAuth = true) => { const res = mkRes(); const next = vi.fn(); await requireTransactionAuthorisation(purpose as any)(mkReq(body, withAuth), res, next); return { res, next }; };

describe("the six payment-authorised routes already refuse a missing or non-string idempotency key", () => {
  beforeEach(() => { delete process.env.TRANSACTION_AUTH_ENFORCED; getBoundDevice.mockReset(); sessionIdOf.mockReset(); consumeAuthorisationDetailed.mockReset(); });

  it("the table of valid payments in this test covers exactly the six authorised purposes (a new purpose forces this test to be updated)", () => {
    expect([...AUTH_PURPOSES].sort()).toEqual(Object.keys(VALID).sort());
    expect(AUTH_PURPOSES.length).toBe(6);
  });

  it.each([...AUTH_PURPOSES])("PROVES %s: a request with NO idempotencyKey is refused 400 TRANSACTION_AUTH_INVALID_REQUEST before any database call", async (purpose) => {
    const { res, next } = await run(purpose, { ...VALID[purpose] });
    expect(res.statusCode).toBe(400); expect(res.body.code).toBe("TRANSACTION_AUTH_INVALID_REQUEST");
    expect(next).not.toHaveBeenCalled(); expect(getBoundDevice).not.toHaveBeenCalled(); expect(consumeAuthorisationDetailed).not.toHaveBeenCalled();
  });

  it.each([...AUTH_PURPOSES])("PROVES %s: a NON-STRING key (null, a number, an object, an array, a boolean) is refused the same way", async (purpose) => {
    for (const bad of [null, 12345, { k: "v" }, ["k"], true]) {
      const { res, next } = await run(purpose, { ...VALID[purpose], idempotencyKey: bad });
      expect(res.statusCode, `key ${JSON.stringify(bad)}`).toBe(400); expect(res.body.code).toBe("TRANSACTION_AUTH_INVALID_REQUEST"); expect(next).not.toHaveBeenCalled();
    }
    expect(consumeAuthorisationDetailed).not.toHaveBeenCalled();
  });

  it("PROVES the order of checks: no authorisation header gives 403 TRANSACTION_AUTH_REQUIRED, and a valid string key with the authorisation consumed reaches the route", async () => {
    const noAuth = await run("transfer", { ...VALID.transfer, idempotencyKey: "k-1" }, false);
    expect(noAuth.res.statusCode).toBe(403); expect(noAuth.res.body.code).toBe("TRANSACTION_AUTH_REQUIRED");
    getBoundDevice.mockResolvedValue({ device_id: "d1" }); sessionIdOf.mockReturnValue("sess-1"); consumeAuthorisationDetailed.mockResolvedValue({ outcome: "consumed", method: "pin" });
    const ok = await run("transfer", { ...VALID.transfer, idempotencyKey: "k-1" });
    expect(ok.next).toHaveBeenCalledTimes(1); expect(ok.res.locals.transactionAuthorisation.idempotencyKey).toBe("k-1");
  });

  // Day 15: this case used to DOCUMENT a gap (Day 12, OW-83: an empty-string key passed the gate and the resolver then replaced it with a random key). It is INVERTED here now that the gate applies the shared strict rule.
  const BAD_KEYS: Array<[string, unknown]> = [["empty string", ""], ["whitespace only", "        "], ["tab, newline and spaces", "\t\n \r"], ["129 characters", "a".repeat(129)], ["a space inside", "idem 12345678"],
    ["a slash", "idem/12345678"], ["a semicolon", "idem;12345678"], ["non-ASCII", "idém-12345678"], ["leading space", " idem-12345678"], ["trailing space", "idem-12345678 "]];

  it.each([...AUTH_PURPOSES])("OW-83 CLOSED for %s: an empty, whitespace-only, over-long or badly-formed key is refused 400 TRANSACTION_AUTH_INVALID_REQUEST before any database call", async (purpose) => {
    for (const [label, bad] of BAD_KEYS) {
      const { res, next } = await run(purpose, { ...VALID[purpose], idempotencyKey: bad });
      expect(res.statusCode, label).toBe(400); expect(res.body.code, label).toBe("TRANSACTION_AUTH_INVALID_REQUEST"); expect(next, label).not.toHaveBeenCalled();
    }
    expect(getBoundDevice).not.toHaveBeenCalled(); expect(sessionIdOf).not.toHaveBeenCalled(); expect(consumeAuthorisationDetailed).not.toHaveBeenCalled();
  });

  it.each([...AUTH_PURPOSES])("%s: a VALID key passes through BYTE FOR BYTE and the signed payment hash binds EXACTLY that key (nothing trimmed, changed or replaced)", async (purpose) => {
    getBoundDevice.mockResolvedValue({ device_id: "d1" }); sessionIdOf.mockReturnValue("sess-1"); consumeAuthorisationDetailed.mockResolvedValue({ outcome: "consumed", method: "pin" });
    for (const k of ["idem-1731920000000-k3j9x0ab-p0q8r7st", "A", "a".repeat(128), "Key_With.Mixed-Case:And_Colon.9", "0123456789"]) {
      consumeAuthorisationDetailed.mockClear();
      const body = { ...VALID[purpose], idempotencyKey: k };
      const { res, next } = await run(purpose, body);
      expect(next, k).toHaveBeenCalledTimes(1); expect(res.locals.transactionAuthorisation.idempotencyKey).toBe(k);
      const expectedHash = paymentHash(canonicalPayment(purpose as any, body)!, { userId: "user-1", sessionId: "sess-1", deviceId: "d1", idempotencyKey: k });
      expect(consumeAuthorisationDetailed).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: k, hash: expectedHash }));
    }
  });

  it("DIFFERENT valid keys over IDENTICAL payment details bind DIFFERENT hashes (two identical payments can be two legitimate payments); the SAME key binds the SAME hash (a retry matches)", () => {
    const body = (k: string) => ({ ...VALID.transfer, idempotencyKey: k });
    const h = (k: string) => paymentHash(canonicalPayment("transfer", body(k))!, { userId: "user-1", sessionId: "s", deviceId: "d", idempotencyKey: k });
    expect(h("key-aaaaaaaa")).not.toBe(h("key-bbbbbbbb")); expect(h("key-aaaaaaaa")).toBe(h("key-aaaaaaaa"));
  });

  it("the shared resolver is UNCHANGED (still used by the deferred Emergency Fund repayment route): an empty key there still becomes a random server key; the six routes no longer reach it with one", () => {
    const a = resolveIdempotencyKey({ clientKey: "", route: "x", userId: "user-1" }); const b = resolveIdempotencyKey({ clientKey: "", route: "x", userId: "user-1" });
    expect(a).toMatch(/^srv-/); expect(a).not.toBe(b);
  });
});

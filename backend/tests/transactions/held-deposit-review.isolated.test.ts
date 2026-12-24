import { describe, it, expect } from "vitest";
import { isHeldForAmountReview, isResolvedAmountReview, heldForReviewMessage, customerSafeTransaction, checkMismatchRelease } from "../../src/lib/heldDepositReview";

const av = (over: Record<string, unknown> = {}) => ({ amountVerification: { status: "quarantined", reason: "amount_lower", requestedAmount: 5000, confirmedAmount: 3000, providerReference: "P1", providerEvidence: { secret: "x" }, providerAmountRaw: "3000", suspenseTransactionId: "s1", ...over } });
const deposit = { id: "d1", initiated_by: "u1", total_amount: 5000, currency: "NGN", metadata: av() };
const suspense = { total_amount: 3000, currency: "NGN", providerReference: "P1", metadata: { amountMismatch: { depositTransactionId: "d1", confirmedAmount: 3000 } } };
const ok = { fundsConfirmed: true, confirmationSource: "VFD statement line 2026-11-10 #4411", confirmedAmount: 3000 };
const base = { suspense, deposit, destinationUserId: "u1", evidence: ok, providerMock: false };

describe("customer-facing state", () => {
  it("a quarantined mismatch is held for review, not failed, in either internal status", () => {
    expect(isHeldForAmountReview({ status: "failed", metadata: av() })).toBe(true);
    expect(isHeldForAmountReview({ status: "pending", metadata: av() })).toBe(true);
    expect(isHeldForAmountReview({ status: "success", metadata: av() })).toBe(false);
    expect(isHeldForAmountReview({ status: "failed", metadata: {} })).toBe(false);
  });
  it("says what was received, in plain words", () => { expect(heldForReviewMessage(av())).toMatch(/Held for review: we received ₦3,000 instead of ₦5,000/); });
  it("a missing amount gets a different, honest message", () => { expect(heldForReviewMessage(av({ reason: "amount_missing", confirmedAmount: undefined }))).toMatch(/did not state a clear amount/); });
  it("once released or refunded it is no longer held and is marked resolved", () => {
    const m = av({ resolution: { kind: "released" } });
    expect(isHeldForAmountReview({ status: "failed", metadata: m })).toBe(false); expect(isResolvedAmountReview({ metadata: m })).toBe(true);
  });
  it("the customer view drops provider evidence and staging pointers but keeps the status and amounts", () => {
    const out = customerSafeTransaction({ status: "failed", metadata: av() });
    const text = JSON.stringify(out); expect(text).not.toMatch(/providerEvidence|providerAmountRaw|suspenseTransactionId|secret/);
    expect(out.displayStatus).toBe("held_for_review"); expect(out.status).toBe("failed"); expect((out.metadata as any).amountVerification.confirmedAmount).toBe(3000);
  });
  it("an ordinary transaction is unchanged", () => { const o = customerSafeTransaction({ status: "success", metadata: { a: 1 } }); expect(o.displayStatus).toBe("success"); expect(o.metadata).toEqual({ a: 1 }); });
});

describe("release checks (staff must prove it before staged money moves)", () => {
  it("passes when every check holds", () => { expect(checkMismatchRelease(base)).toEqual({ ok: true, problems: [], mockEvidence: false }); });
  it("an ordinary (non-mismatch) suspense item is left to the ordinary rules", () => { expect(checkMismatchRelease({ ...base, suspense: { ...suspense, metadata: {} } }).ok).toBe(true); });
  it("refuses a different customer", () => { expect(checkMismatchRelease({ ...base, destinationUserId: "u2" }).problems.join()).toMatch(/not the customer/); });
  it("refuses an amount that differs from the provider-confirmed amount, on either side", () => {
    expect(checkMismatchRelease({ ...base, suspense: { ...suspense, total_amount: 5000 } }).problems.join()).toMatch(/not the provider-confirmed/);
    expect(checkMismatchRelease({ ...base, evidence: { ...ok, confirmedAmount: 4000 } }).problems.join()).toMatch(/does not match/);
  });
  it("refuses without confirmation that funds arrived, or without its source", () => {
    expect(checkMismatchRelease({ ...base, evidence: { ...ok, fundsConfirmed: false } }).ok).toBe(false);
    expect(checkMismatchRelease({ ...base, evidence: { ...ok, confirmationSource: "ok" } }).ok).toBe(false);
  });
  it("refuses a non-NGN currency and a different provider reference", () => {
    expect(checkMismatchRelease({ ...base, suspense: { ...suspense, currency: "USD" } }).ok).toBe(false);
    expect(checkMismatchRelease({ ...base, suspense: { ...suspense, providerReference: "P2" } }).problems.join()).toMatch(/reference/);
  });
  it("refuses when the original deposit is missing or has no recorded confirmation", () => {
    expect(checkMismatchRelease({ ...base, deposit: null }).ok).toBe(false);
    expect(checkMismatchRelease({ ...base, deposit: { ...deposit, metadata: {} } }).ok).toBe(false);
  });
  it("flags mock evidence so it can never be mistaken for real money", () => { expect(checkMismatchRelease({ ...base, providerMock: true }).mockEvidence).toBe(true); });
});

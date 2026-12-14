import { describe, it, expect } from "vitest";
// The app's decision about what to show after a transfer/withdrawal request. It is a pure function with no React
// Native imports, so it is tested here against the exact response shapes the backend now sends.
import { describeTransferOutcome } from "../../../src/lib/transferOutcome";

describe("describeTransferOutcome: the 'Transfer Successful!' screen is only for a real success", () => {
  it("a normal 201 with a reference is a success", () => {
    expect(describeTransferOutcome({ success: true, reference: "WDR-1" })).toEqual({ kind: "success" });
  });

  it("'processing' (the bank's result is not known yet) is NOT a success and tells the customer not to try again", () => {
    const o = describeTransferOutcome({ success: true, status: "processing", reference: "WDR-1" });
    expect(o.kind).toBe("pending");
    if (o.kind === "pending") {
      expect(o.message).toMatch(/do not try again/i);
      expect(o.message).toMatch(/History/);
      expect(o.message).toMatch(/money will be returned/i);
    }
  });

  it("a withdrawal held for security review (202, requiresManualReview) is pending, not successful, and says nothing left the wallet", () => {
    const o = describeTransferOutcome({ success: true, requiresManualReview: true });
    expect(o.kind).toBe("pending");
    if (o.kind === "pending") expect(o.message).toMatch(/No money has left your wallet/);
  });

  it("a replay of an attempt that is still pending is pending", () => {
    expect(describeTransferOutcome({ success: true, status: "pending", idempotentReplay: true }).kind).toBe("pending");
  });

  it("a replay of an attempt that failed is a failure, not a success (previously shown as 'Transfer Successful!')", () => {
    expect(describeTransferOutcome({ success: false, requiresRetry: true, status: "failed", idempotentReplay: true }).kind).toBe("failed");
  });

  it("a reversed transfer says the money was returned", () => {
    const o = describeTransferOutcome({ success: true, status: "reversed" });
    expect(o.kind).toBe("failed");
    if (o.kind === "failed") expect(o.message).toMatch(/returned to your wallet/);
  });

  it("a missing response is never a success", () => {
    expect(describeTransferOutcome(null).kind).toBe("failed");
    expect(describeTransferOutcome(undefined).kind).toBe("failed");
  });
});

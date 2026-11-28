import { describe, it, expect } from "vitest";
// FI-040: the customer app's contribution outcome logic, imported straight from the app source.
import { describeContributionOutcome, describeContributionError, contributionReceipt, mayRenewIdempotencyKey, type ContributionResponse } from "../../../src/lib/contributionOutcome";

// The server's real answers (routes/groups.ts contribute, lib/idempotency.ts describeIdempotentReplay).
const CONFIRMED_201: ContributionResponse = { success: true, transactionId: "t1", reference: "REF-1", amount: 1000, groupName: "Ajo", contributionStatus: "paid_on_time", message: "Contribution successful" };
const REPLAY_SUCCESS_200: ContributionResponse = { success: true, transactionId: "t1", reference: "REF-1", status: "success", idempotentReplay: true };
const PROCESSING_202: ContributionResponse = { success: true, status: "processing", transactionId: "t1", reference: "REF-1", amount: 1000 };
const REPLAY_PENDING_202: ContributionResponse = { success: true, status: "pending", transactionId: "t1", reference: "REF-1" };
const REPLAY_FAILED_200: ContributionResponse = { success: false, status: "failed", transactionId: "t1", reference: "REF-1", idempotentReplay: true };
const REPLAY_REVERSED_200: ContributionResponse = { success: false, status: "reversed", transactionId: "t1", reference: "REF-1" };

describe("FI-040: what a contribution answer means to the customer", () => {
  it("SUCCESS only for an explicit confirmation: the 201 answer and a replay of a completed request", () => {
    expect(describeContributionOutcome(CONFIRMED_201)).toEqual({ kind: "success", reference: "REF-1" });
    expect(describeContributionOutcome(REPLAY_SUCCESS_200).kind).toBe("success");
  });

  it("PROCESSING (HTTP 202) is NEVER success: it says verification is ongoing and not to pay again", () => {
    for (const r of [PROCESSING_202, REPLAY_PENDING_202]) {
      const o = describeContributionOutcome(r);
      expect(o.kind).toBe("processing");
      if (o.kind === "processing") { expect(o.message).toMatch(/being verified/i); expect(o.message).toMatch(/don't pay again/i); expect(o.reference).toBe("REF-1"); }
    }
    // "success: true" in a 202 body is the server's request-accepted flag, not a payment confirmation
    expect(PROCESSING_202.success).toBe(true);
    expect(describeContributionOutcome(PROCESSING_202).kind).not.toBe("success");
  });

  it("FAILURE is never success: a replayed failed or reversed request is a failure with its reference and a next step", () => {
    const f = describeContributionOutcome(REPLAY_FAILED_200); const r = describeContributionOutcome(REPLAY_REVERSED_200);
    expect(f.kind).toBe("failed"); expect(r.kind).toBe("failed");
    if (f.kind === "failed") { expect(f.message).toMatch(/history/i); expect(f.reference).toBe("REF-1"); }
    if (r.kind === "failed") expect(r.message).toMatch(/money was returned/i);
  });

  it("an empty, missing or unrecognised answer is never inferred to be success", () => {
    for (const r of [null, undefined, {} as ContributionResponse, { message: "ok" } as ContributionResponse, { success: true, status: "weird" } as ContributionResponse, { status: "success" } as ContributionResponse]) {
      expect(describeContributionOutcome(r).kind, JSON.stringify(r)).not.toBe("success");
    }
  });

  it("a thrown refusal from the server is a definite failure; a lost connection is an UNKNOWN outcome, not a failure", () => {
    const refused = describeContributionError(new Error("x"), true, "You've already contributed for cycle 3.");
    expect(refused.kind).toBe("failed"); expect(refused.definite).toBe(true); expect(refused.message).toMatch(/already contributed/);
    const lost = describeContributionError(new Error("Network request failed"), false);
    expect(lost.kind).toBe("processing"); expect(lost.definite).toBe(false); expect(lost.message).toMatch(/don't pay again yet/i);
  });

  it("the receipt shows the amount, group, the cycle the customer confirmed and the transaction reference when available", () => {
    expect(contributionReceipt({ amount: 1500, groupName: "Ajo", cycle: 3, reference: "REF-1" })).toBe("₦1,500 has been added to Ajo's pool.\nCycle: 3\nReference: REF-1");
    expect(contributionReceipt({ amount: 1500, groupName: "Ajo" })).toBe("₦1,500 has been added to Ajo's pool.");
  });
});

type Last = "none" | "success" | "processing" | "failed-definite" | "unknown";

// A faithful stand-in for the server's duplicate protection: ONE contribution per idempotency key, and one per member and cycle.
function fakeServer() {
  const byKey = new Map<string, ContributionResponse>(); let contributions = 0; let paidCycle = false; let lose = false; let processing = false;
  return {
    get contributions() { return contributions; },
    loseNextResponse() { lose = true; }, answerProcessing() { processing = true; },
    async post(key: string): Promise<ContributionResponse> {
      const seen = byKey.get(key);
      if (seen) return { ...seen, idempotentReplay: true };
      if (paidCycle) throw Object.assign(new Error("You've already contributed for cycle 3."), { api: true });
      if (processing) { processing = false; const r: ContributionResponse = { success: true, status: "processing", reference: "REF-9" }; byKey.set(key, r); return r; }
      contributions += 1; paidCycle = true;
      byKey.set(key, { success: true, status: "success", reference: "REF-9" });
      if (lose) { lose = false; throw new Error("Network request failed"); }
      return { success: true, reference: "REF-9", amount: 1000, groupName: "Ajo", contributionStatus: "paid_on_time" };
    },
  };
}

// The screen's own sequence: a new key only when mayRenewIdempotencyKey allows it; one request per tap; never an automatic second payment.
function screen(server: ReturnType<typeof fakeServer>) {
  let key = "k0"; let n = 0; let last: Last = "none"; let inFlight = false;
  return {
    get key() { return key; },
    async tapPay(): Promise<string> {
      if (inFlight) return "ignored";
      inFlight = true;
      if (mayRenewIdempotencyKey(last)) key = `k${++n}`;
      try {
        const o = describeContributionOutcome(await server.post(key));
        last = o.kind === "success" ? "success" : o.kind === "processing" ? "processing" : "failed-definite";
        return o.kind;
      } catch (e) {
        const o = describeContributionError(e, (e as { api?: boolean }).api === true, (e as Error).message);
        last = o.definite ? "failed-definite" : "unknown";
        return o.kind;
      } finally { inFlight = false; }
    },
  };
}

describe("FI-040: retry never creates a duplicate contribution", () => {
  it("the response is lost after the money moved: the retry keeps the SAME key, gets the original answer, one contribution", async () => {
    const s = fakeServer(); const app = screen(s); s.loseNextResponse();
    expect(await app.tapPay()).toBe("processing");   // unknown: neither a failure nor a success
    const keyAfter = app.key;
    expect(await app.tapPay()).toBe("success");       // the replay confirms the original
    expect(app.key).toBe(keyAfter);
    expect(s.contributions).toBe(1);
  });

  it("an answer of processing, then a retry: same key, and processing is never shown as success", async () => {
    const s = fakeServer(); const app = screen(s); s.answerProcessing();
    expect(await app.tapPay()).toBe("processing");
    const k = app.key;
    expect(await app.tapPay()).toBe("processing");
    expect(app.key).toBe(k);
    expect(s.contributions).toBe(0);
  });

  it("after a confirmed success a further payment attempt for the same cycle is refused by the server (a new key does not pay twice)", async () => {
    const s = fakeServer(); const app = screen(s);
    expect(await app.tapPay()).toBe("success");
    expect(await app.tapPay()).toBe("failed");
    expect(s.contributions).toBe(1);
  });

  it("a second tap while a request is in flight sends nothing", async () => {
    const s = fakeServer(); const app = screen(s);
    const [a, b] = await Promise.all([app.tapPay(), app.tapPay()]);
    expect([a, b].sort()).toEqual(["ignored", "success"]);
    expect(s.contributions).toBe(1);
  });

  it("the key may be renewed only after a definite result", () => {
    expect(mayRenewIdempotencyKey("none")).toBe(true);
    expect(mayRenewIdempotencyKey("success")).toBe(true);
    expect(mayRenewIdempotencyKey("failed-definite")).toBe(true);
    expect(mayRenewIdempotencyKey("processing")).toBe(false);
    expect(mayRenewIdempotencyKey("unknown")).toBe(false);
  });
});

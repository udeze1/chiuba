import { describe, it, expect } from "vitest";
import { approvalThreshold, needsApproval, evaluateApproval, APPROVAL_TTL_MS, DEFAULT_PRODUCTION_THRESHOLD_NGN } from "../../src/lib/adminApprovals";

const NOW = Date.parse("2026-10-09T12:00:00Z");
const at = (msAgo: number) => new Date(NOW - msAgo).toISOString();
const row = (id: string, actor: string, type: string, msAgo: number, meta: Record<string, unknown> | null = null) =>
  ({ id, actor_id: actor, action_type: type, created_at: at(msAgo), metadata: meta });

describe("approval threshold", () => {
  it("is off outside production unless set, and defaults to ₦100,000 in production", () => {
    expect(approvalThreshold({ NODE_ENV: "development" } as never)).toBe(0);
    expect(approvalThreshold({ NODE_ENV: "production" } as never)).toBe(DEFAULT_PRODUCTION_THRESHOLD_NGN);
    expect(approvalThreshold({ NODE_ENV: "production", ADMIN_APPROVAL_THRESHOLD_NGN: "0" } as never)).toBe(0);
    expect(approvalThreshold({ NODE_ENV: "development", ADMIN_APPROVAL_THRESHOLD_NGN: "50000" } as never)).toBe(50000);
    expect(approvalThreshold({ NODE_ENV: "production", ADMIN_APPROVAL_THRESHOLD_NGN: "junk" } as never)).toBe(DEFAULT_PRODUCTION_THRESHOLD_NGN);
  });
  it("needs approval at or above the threshold only, and never when off", () => {
    expect(needsApproval(100_000, 100_000)).toBe(true);
    expect(needsApproval(99_999, 100_000)).toBe(false);
    expect(needsApproval(5_000_000, 0)).toBe(false);
  });
});

describe("evaluateApproval", () => {
  const req = row("r1", "alice", "approval_requested", 60_000, { action: "reverse_transaction" });
  it("no request yet", () => expect(evaluateApproval([], "alice", NOW)).toEqual({ state: "none" }));
  it("a request nobody approved is pending", () => expect(evaluateApproval([req], "alice", NOW)).toMatchObject({ state: "pending", requestId: "r1" }));
  it("a different admin's grant makes it granted", () => {
    const grant = row("g1", "bob", "approval_granted", 30_000, { requestId: "r1" });
    expect(evaluateApproval([req, grant], "alice", NOW)).toMatchObject({ state: "granted", requestId: "r1", approvedBy: "bob" });
  });
  it("the requester cannot approve their own request", () => {
    const self = row("g1", "alice", "approval_granted", 30_000, { requestId: "r1" });
    expect(evaluateApproval([req, self], "alice", NOW)).toMatchObject({ state: "pending" });
  });
  it("a grant for someone else's request does not count", () => {
    const other = row("g1", "bob", "approval_granted", 30_000, { requestId: "other" });
    expect(evaluateApproval([req, other], "alice", NOW)).toMatchObject({ state: "pending" });
  });
  it("an approval is used once: after it is consumed the action needs a new request", () => {
    const grant = row("g1", "bob", "approval_granted", 30_000, { requestId: "r1" });
    const used = row("c1", "alice", "approval_consumed", 10_000, { requestId: "r1" });
    expect(evaluateApproval([req, grant, used], "alice", NOW)).toEqual({ state: "none" });
  });
  it("a rejected request is closed, so a fresh one can be made", () => {
    const rejected = row("x1", "bob", "approval_rejected", 30_000, { requestId: "r1" });
    expect(evaluateApproval([req, rejected], "alice", NOW)).toEqual({ state: "none" });
  });
  it("requests and grants expire after 24 hours", () => {
    const old = row("r0", "alice", "approval_requested", APPROVAL_TTL_MS + 1000, { action: "reverse_transaction" });
    const grant = row("g0", "bob", "approval_granted", APPROVAL_TTL_MS - 1000, { requestId: "r0" });
    expect(evaluateApproval([old, grant], "alice", NOW)).toEqual({ state: "expired" });
  });
  it("another admin's request does not satisfy mine", () => {
    const theirs = row("r9", "carol", "approval_requested", 60_000, { action: "reverse_transaction" });
    const grant = row("g9", "bob", "approval_granted", 30_000, { requestId: "r9" });
    expect(evaluateApproval([theirs, grant], "alice", NOW)).toEqual({ state: "none" });
  });
  it("a grant dated before its request is ignored", () => {
    const early = row("g1", "bob", "approval_granted", 120_000, { requestId: "r1" });
    expect(evaluateApproval([req, early], "alice", NOW)).toMatchObject({ state: "pending" });
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";

// FG-07 (launch blocker; founder-APPROVED correction, 10 December 2026): the rule engine used to read a risk-state READ ERROR as "normal", and the risk-policy read used to answer "no review" on an error, so a database read
// failure let outward payments through (fail-open). Approved scope, implemented in lib/rules.ts, lib/riskPolicy.ts and lib/scheduledPayments.ts:
//   * an ABSENT risk row (and an absent policy row) keeps its old meaning (nothing to restrict / no review);
//   * an UNREADABLE risk state refuses the five outward actions (transfer, withdraw, airtime, data, bill) with a customer-safe, retryable message, and does NOT change deposit, contribution, payout or early payout;
//   * an UNREADABLE policy holds a withdrawal for review (the threshold cannot be known, so every withdrawal is held) and refuses a utility payment before any debit (retryable);
//   * a scheduled airtime run that is refused only because of an unreadable state or policy leaves the schedule PENDING for the next run (option B); see fg07-scheduled-airtime-retry.isolated.test.ts.
// SIMULATED: the real rule engine and the real policy evaluation over a fake database. NOT shown: hosted behaviour, real read failures, payout obstruction records (they need migrations and are NOT part of this change).
const h = vi.hoisted(() => ({ riskState: "normal" as string | null, riskReadError: false, policyReadError: false, policyMissing: false }));
vi.mock("../../src/lib/supabase", () => {
  const b = (t: string) => {
    let policyType = "";
    const q: Record<string, unknown> = {};
    for (const m of ["select", "neq", "in", "gte", "lte", "gt", "lt", "order", "limit", "is", "or", "insert", "update", "upsert", "delete", "match", "contains"]) q[m] = () => q;
    q.eq = (c: string, v: string) => { if (c === "policy_type") policyType = v; return q; };
    const row = () => t === "risk_policies" ? (h.policyMissing ? null : { id: "p", config: { amountThreshold: policyType === "withdrawal_manual_review" ? 1_000_000 : 100_000, requireOnRiskStates: ["review"] } })
      : t === "risk_profiles" ? (h.riskState === null ? null : { risk_state: h.riskState }) : t === "kyc_profiles" ? { kyc_tier: 3 } : t === "identity_verification" ? { selfie_verified: true } : t === "accounts" ? { balance: 10_000_000 } : null;
    const failing = () => (t === "risk_profiles" && h.riskReadError) || (t === "risk_policies" && h.policyReadError);
    const one = async () => failing() ? { data: null, error: { message: "simulated read failure" } } : { data: row(), error: null };
    q.single = one; q.maybeSingle = one;
    q.then = (res: (v: unknown) => unknown) => Promise.resolve(failing() ? { data: null, error: { message: "simulated read failure" } } : { data: t === "transactions" ? [] : row(), error: null }).then(res);
    return q;
  };
  return { supabase: { from: b, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getRestrictedOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 20_000, NEW_DEVICE_WINDOW_HOURS: 24 }));
import { enforceRules } from "../../src/lib/rules";
import { evaluateRiskPolicy } from "../../src/lib/riskPolicy";

const OUTWARD = ["transfer", "withdraw", "airtime", "data", "bill"] as const;
const UTILITIES = ["airtime", "data", "bill"] as const;
const UNCHANGED = ["deposit", "contribution", "payout", "early_payout"] as const;
const run = (action: string, amount = 5_000) => enforceRules("u1", action as never, { amount, groupId: "g1" });
const COULDNT = /couldn.t check your account just now/i;
beforeEach(() => { h.riskState = "normal"; h.riskReadError = false; h.policyReadError = false; h.policyMissing = false; });

describe("controls: the intended semantics are preserved", () => {
  it.each(["withdraw", "airtime", "transfer"] as const)("a readable 'restricted' state still blocks %s", async (a) => { h.riskState = "restricted"; expect((await run(a)).allowed).toBe(false); });
  it.each(OUTWARD)("a customer with NO risk row (nothing to restrict) is still allowed %s", async (a) => { h.riskState = null; const r = await run(a); expect(r.allowed).toBe(true); expect(r.retryable).toBeUndefined(); });
  it("a readable normal state with a readable policy allows a small withdrawal and holds a large one", async () => { expect((await run("withdraw")).allowed).toBe(true); expect((await run("withdraw", 1_000_001)).requiresManualReview).toBe(true); });
  it("an ABSENT policy row still means no review (a missing row is not a read failure)", async () => { h.policyMissing = true; const w = await run("withdraw", 5_000_000); expect(w.allowed).toBe(true); expect(w.requiresManualReview).toBeFalsy(); for (const a of UTILITIES) expect((await run(a, 5_000_000)).allowed).toBe(true); });
});

describe("FG-07: an UNREADABLE risk state refuses the five outward actions (fail closed), safely and retryably", () => {
  it.each(OUTWARD)("%s is refused with the customer-safe message and marked retryable", async (a) => {
    h.riskState = "restricted"; h.riskReadError = true;                                    // stored state is restricted but the read fails: never read as normal
    const r = await run(a); expect(r.allowed).toBe(false); expect(r.decision).toBe("block"); expect(r.reason).toMatch(COULDNT); expect(r.reason).toMatch(/Nothing has been taken/); expect(r.reason).not.toMatch(/restricted/i); expect(r.retryable).toBe(true); expect(r.riskSeverity).toBe("high"); expect(r.requiresManualReview).toBeFalsy();
  });
  it.each(UNCHANGED)("%s is NOT refused because of an unreadable risk state (scope: deposits, contributions and payouts are unchanged)", async (a) => {
    h.riskReadError = true; const r = await run(a); expect(r.reason ?? "").not.toMatch(COULDNT); expect(r.retryable).toBeUndefined();
  });
  it("the refusal is not produced when the state is readable (no false positives)", async () => { for (const a of OUTWARD) { const r = await run(a); expect(r.retryable).toBeUndefined(); } });
});

describe("FG-07: an UNREADABLE policy holds a withdrawal and refuses a utility payment before any debit", () => {
  it("a large withdrawal is held for review (allowed to be recorded, never auto-completed)", async () => { h.policyReadError = true; const r = await run("withdraw", 1_000_001); expect(r.allowed).toBe(true); expect(r.requiresManualReview).toBe(true); });
  it("a SMALL withdrawal is also held, because the threshold cannot be known while the policy is unreadable (documented consequence: every withdrawal is held until the policy can be read)", async () => { h.policyReadError = true; const r = await run("withdraw", 100); expect(r.requiresManualReview).toBe(true); });
  it.each(UTILITIES)("%s is refused before any debit with the retryable message", async (a) => { h.policyReadError = true; const r = await run(a, 100); expect(r.allowed).toBe(false); expect(r.reason).toMatch(COULDNT); expect(r.retryable).toBe(true); });
  it("the policy evaluation itself reports the failure explicitly and still treats an absent row as no review", async () => {
    h.policyReadError = true; const bad = await evaluateRiskPolicy("withdrawal_manual_review", { amount: 1 }); expect(bad.requiresReview).toBe(true); expect(bad.unreadable).toBe(true); expect(bad.policyId).toBeNull();
    h.policyReadError = false; h.policyMissing = true; const none = await evaluateRiskPolicy("withdrawal_manual_review", { amount: 1 }); expect(none.requiresReview).toBe(false); expect(none.unreadable).toBeUndefined();
  });
  it("a readable policy that does not trigger is not reported as unreadable", async () => { const ok = await evaluateRiskPolicy("withdrawal_manual_review", { amount: 1 }); expect(ok.requiresReview).toBe(false); expect(ok.unreadable).toBeUndefined(); });
});

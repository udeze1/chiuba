import { describe, it, expect, vi, beforeEach } from "vitest";

// FG-05 (founder-APPROVED 10 December 2026, decision D-05a): a SCORE-driven restricted risk state blocks only the five outward actions (transfer, withdraw, airtime, data, bill); a SANCTIONS-driven one keeps all nine. The source is read from the
// sanctions records (a recorded match, or a sanctions hold on the identity record); a source that cannot be read counts as sanctions. Spendability and group admission (lib/spendability.ts) are deliberately UNCHANGED. The REAL rule engine over a fake
// database. NOT shown: hosted behaviour. NOT done: the 72-hour fall to review (D-05b), which needs a migration and stays blocked.
const h = vi.hoisted(() => ({ riskState: "restricted" as string, sanctionsMatch: false, flagMatch: false, flagOtherType: false, kycStatus: null as string | null, sanctionsError: false, flagsError: false, kycError: false }));
vi.mock("../../src/lib/supabase", () => {
  const b = (t: string) => {
    const q: Record<string, unknown> = {};
    for (const m of ["select", "eq", "neq", "in", "gte", "lte", "gt", "lt", "order", "limit", "is", "or", "insert", "update", "upsert", "delete", "match", "contains"]) q[m] = () => q;
    const failing = () => (t === "sanctions_checks" && h.sanctionsError) || (t === "fraud_flags" && h.flagsError) || (t === "kyc_profiles" && h.kycError);
    const row = () => t === "risk_profiles" ? { risk_state: h.riskState } : t === "kyc_profiles" ? { kyc_tier: 3, kyc_status: h.kycStatus } : t === "identity_verification" ? { selfie_verified: true } : t === "accounts" ? { balance: 10_000_000 } : t === "risk_policies" ? null : null;
    const one = async () => failing() ? { data: null, error: { message: "simulated read failure" } } : { data: row(), error: null };
    q.single = one; q.maybeSingle = one;
    q.then = (res: (v: unknown) => unknown) => Promise.resolve(failing() ? { data: null, error: { message: "simulated read failure" } } : { data: t === "sanctions_checks" ? (h.sanctionsMatch ? [{ result: "match" }] : []) : t === "fraud_flags" ? (h.flagMatch ? [{ id: "f1" }] : [])  : t === "transactions" ? [] : row(), error: null }).then(res);
    return q;
  };
  return { supabase: { from: b, rpc: async () => ({ data: null, error: null }) } };
});
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getRestrictedOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 20_000, NEW_DEVICE_WINDOW_HOURS: 24 }));
import { enforceRules, ENFORCEMENT_RULES } from "../../src/lib/rules";
import { getSpendability } from "../../src/lib/spendability";

const OUTWARD = ["transfer", "withdraw", "airtime", "data", "bill"] as const;
const OTHER = ["deposit", "contribution", "payout", "early_payout"] as const;
const run = (action: string) => enforceRules("u1", action as never, { amount: 5_000, groupId: "g1" });
const blockedByRestriction = (r: Awaited<ReturnType<typeof run>>) => r.allowed === false && r.ruleId === ENFORCEMENT_RULES.RISK_STATE_RESTRICTED;
beforeEach(() => { h.riskState = "restricted"; h.sanctionsMatch = false; h.flagMatch = false; h.kycStatus = null; h.sanctionsError = false; h.flagsError = false; h.kycError = false; });

describe("a SCORE-driven restriction (no sanctions record, source readable)", () => {
  it.each(OUTWARD)("still blocks %s", async (a) => { expect(blockedByRestriction(await run(a))).toBe(true); });
  it.each(OTHER)("does NOT block %s on the restriction alone (D-05a: deposits, contributions and payouts are not independently blocked)", async (a) => { expect(blockedByRestriction(await run(a))).toBe(false); });
});

describe("a SANCTIONS-driven restriction keeps all nine actions blocked", () => {
  it.each([...OUTWARD, ...OTHER])("recorded sanctions match: %s is blocked", async (a) => { h.sanctionsMatch = true; expect(blockedByRestriction(await run(a))).toBe(true); });
  it.each([...OUTWARD, ...OTHER])("a sanctions_match FRAUD FLAG with NO check row (screening could not save its row): %s is blocked", async (a) => { h.flagMatch = true; h.sanctionsMatch = false; expect(blockedByRestriction(await run(a))).toBe(true); });
  it.each([...OUTWARD, ...OTHER])("matches in BOTH sources: %s is blocked", async (a) => { h.flagMatch = true; h.sanctionsMatch = true; expect(blockedByRestriction(await run(a))).toBe(true); });
  it.each([...OUTWARD, ...OTHER])("sanctions hold on the identity record: %s is blocked", async (a) => { h.kycStatus = "sanctions_review"; expect(blockedByRestriction(await run(a))).toBe(true); });
});

describe("an UNREADABLE source counts as sanctions (fail closed)", () => {
  it.each(OTHER)("sanctions record unreadable: %s is blocked", async (a) => { h.sanctionsError = true; expect(blockedByRestriction(await run(a))).toBe(true); });
  it.each(OTHER)("fraud-flag source unreadable (and no match found in the other source): %s is blocked", async (a) => { h.flagsError = true; expect(blockedByRestriction(await run(a))).toBe(true); });
  it.each(OTHER)("one source unreadable but the other holds a match: %s is blocked", async (a) => { h.sanctionsError = true; h.flagMatch = true; expect(blockedByRestriction(await run(a))).toBe(true); });
  it.each(OTHER)("identity record unreadable: %s is blocked", async (a) => { h.kycError = true; expect(blockedByRestriction(await run(a))).toBe(true); });
});

describe("nothing else changes", () => {
  it.each(OTHER)("a customer who is not restricted is unaffected for %s, and the source is not even read", async (a) => { h.riskState = "normal"; h.sanctionsError = true; h.kycError = true; expect(blockedByRestriction(await run(a))).toBe(false); });
  it.each(["watch", "review"])("state %s never blocks a deposit, contribution or payout through this rule", async (st) => { h.riskState = st; for (const a of OTHER) expect(blockedByRestriction(await run(a))).toBe(false); });
  it("spendability (used for group admission) is UNCHANGED: a score-driven restriction is still 'not spendable'", async () => {
    expect(await getSpendability("u1")).toEqual({ spendable: false, reason: "risk_restricted" });
  });
});

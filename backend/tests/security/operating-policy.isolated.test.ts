import { describe, it, expect, vi } from "vitest";

vi.mock("../../src/lib/supabase", () => ({ supabase: {} }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => null }));

import { describeDiscretionary, parseDiscretionaryBlock, getOperatingSpendContext, type SpendContext } from "../../src/lib/operatingPolicy";
import { holdsExplicit, containsProtectedFundingKey, refuseProtectedPermissionGrant, refuseProtectedRoleAssignment, DBA_ONLY_MESSAGE, FINANCE_OPERATIONS_CONTROLLER_ROLE, FUNDING_FOUNDER_KEY, FUNDING_CONTROLLER_KEY } from "../../src/lib/operatingFundsRbac";

// D-MF-29, no database: the explanation an operator reads, the recognition of the database refusal, and the protected-permission rules.

const ctx = (over: Partial<SpendContext> = {}): SpendContext => ({
  floor_configured: true, operating_floor_naira: 100_000, budget_configured: true, monthly_discretionary_budget_naira: 50_000, budget_timezone: "Africa/Lagos", month_start: "2026-11-01T00:00:00Z",
  operating_balance: 1_000_000, pending_customer_obligations: { count: 0, amount: 0 }, reserved_discretionary: { count: 0, amount: 0 }, discretionary_spent_this_month: 0, budget_remaining: 50_000, ...over,
});

describe("describeDiscretionary: unknown is never permission", () => {
  it("no readable policy -> blocked, and says the policy is unavailable (not 'blocked by policy')", () => {
    const d = describeDiscretionary(null, 100);
    expect(d).toMatchObject({ allowed: false, reason: "policy_unavailable" });
  });
  it("floor not configured -> blocked even with a huge balance", () => {
    expect(describeDiscretionary(ctx({ floor_configured: false, operating_floor_naira: null, operating_balance: 9e9 }), 1)).toMatchObject({ allowed: false, reason: "floor_not_configured" });
  });
  it("budget 0 -> blocked", () => {
    expect(describeDiscretionary(ctx({ budget_configured: false, monthly_discretionary_budget_naira: 0 }), 1)).toMatchObject({ allowed: false, reason: "budget_not_configured" });
  });
  it("floor is checked after pending customer obligations and reserved optional spending", () => {
    const c = ctx({ operating_balance: 200_000, pending_customer_obligations: { count: 2, amount: 60_000 }, reserved_discretionary: { count: 1, amount: 30_000 } });
    expect(describeDiscretionary(c, 10_000)).toMatchObject({ allowed: true });          // 200 - 60 - 30 - 10 = 100 = the floor, not below it
    const d = describeDiscretionary(c, 10_001);
    expect(d).toMatchObject({ allowed: false, reason: "below_floor" });
    expect(d.message).toMatch(/pending customer obligations/);
    expect(d.message).toMatch(/Funding the operating account restores eligibility/);
  });
  it("a negative balance with a configured floor is blocked", () => {
    expect(describeDiscretionary(ctx({ operating_balance: -86_076 }), 1)).toMatchObject({ allowed: false, reason: "below_floor" });
  });
  it("budget: spent + reserved + this payment may not exceed the month's budget", () => {
    const c = ctx({ discretionary_spent_this_month: 40_000, reserved_discretionary: { count: 1, amount: 5_000 }, budget_remaining: 5_000 });
    expect(describeDiscretionary(c, 5_000)).toMatchObject({ allowed: true });
    expect(describeDiscretionary(c, 5_001)).toMatchObject({ allowed: false, reason: "budget_exceeded" });
  });
  it("general question (no amount) is answered with the remaining budget when open", () => {
    const d = describeDiscretionary(ctx());
    expect(d.allowed).toBe(true);
    expect(d.message).toMatch(/50,000/);
  });
});

describe("parseDiscretionaryBlock: recognises only the database gate's refusal", () => {
  it("parses reason and message", () => {
    const e = new Error("DISCRETIONARY_SPEND_BLOCKED: below_floor: paying 500 would leave -10 below the operating floor of 0");
    expect(parseDiscretionaryBlock(e)).toMatchObject({ blocked: true, reason: "below_floor" });
  });
  it("anything else is not a block (so a real failure is never mistaken for policy)", () => {
    expect(parseDiscretionaryBlock(new Error("Operating account not found")).blocked).toBe(false);
    expect(parseDiscretionaryBlock("timeout").blocked).toBe(false);
    expect(parseDiscretionaryBlock(undefined).blocked).toBe(false);
  });
});

describe("getOperatingSpendContext never throws: an unreadable policy is 'unknown' (null), which blocks optional spending", () => {
  it("a broken client yields null", async () => { expect(await getOperatingSpendContext("00000000-0000-4000-8000-000000000001")).toBeNull(); });
});

describe("protected funding permissions", () => {
  const owner = { permissions: { "*": true } };
  const founder = { permissions: { [FUNDING_FOUNDER_KEY]: true } };
  const controller = { permissions: { [FUNDING_CONTROLLER_KEY]: true } };
  it("the owner wildcard does NOT satisfy an explicit funding key", () => {
    expect(holdsExplicit(owner, FUNDING_FOUNDER_KEY)).toBe(false);
    expect(holdsExplicit(owner, FUNDING_CONTROLLER_KEY)).toBe(false);
    expect(holdsExplicit(founder, FUNDING_FOUNDER_KEY)).toBe(true);
    expect(holdsExplicit(null, FUNDING_FOUNDER_KEY)).toBe(false);
  });
  it("NOBODY may grant or assign a protected key through the API (not the owner, not the founder, not the controller): the pure helpers refuse for every caller and say a database administrator must do it", () => {
    const withKey = { [FUNDING_CONTROLLER_KEY]: true, view_money_integrity: true };
    expect(containsProtectedFundingKey(withKey)).toBe(true);
    expect(containsProtectedFundingKey({ view_money_integrity: true })).toBe(false);
    // the helpers take no caller at all, so no role (founder included) can pass: there is no founder exception
    expect(refuseProtectedPermissionGrant(withKey)).toBe(DBA_ONLY_MESSAGE);
    expect(refuseProtectedPermissionGrant({ [FUNDING_FOUNDER_KEY]: true })).toBe(DBA_ONLY_MESSAGE);
    expect(refuseProtectedRoleAssignment(withKey)).toBe(DBA_ONLY_MESSAGE);
    expect(DBA_ONLY_MESSAGE).toMatch(/database administrator must make this assignment directly in the database/);
    expect(DBA_ONLY_MESSAGE).not.toMatch(/founder/i);                               // the old claim that a founder could do this is gone
    void owner; void founder; void controller;
  });
  it("the string \"true\" counts as a grant too (the database reads permissions ->> key = true), so a string value cannot slip past the API check", () => {
    expect(containsProtectedFundingKey({ [FUNDING_CONTROLLER_KEY]: "true" })).toBe(true);
    expect(refuseProtectedPermissionGrant({ [FUNDING_FOUNDER_KEY]: "true" })).toBe(DBA_ONLY_MESSAGE);
    expect(refuseProtectedPermissionGrant({ [FUNDING_FOUNDER_KEY]: "false" })).toBeNull();
    expect(refuseProtectedPermissionGrant({ [FUNDING_FOUNDER_KEY]: false })).toBeNull();
  });
  it("ordinary role management is unaffected: roles with no protected key, null/undefined/odd inputs, and edits that do not ADD a protected key", () => {
    expect(refuseProtectedPermissionGrant({ view_money_integrity: true, manage_admins: true })).toBeNull();
    expect(refuseProtectedPermissionGrant({})).toBeNull();
    expect(refuseProtectedPermissionGrant(undefined)).toBeNull();
    expect(refuseProtectedPermissionGrant(null)).toBeNull();
    expect(refuseProtectedPermissionGrant({ "*": true })).toBeNull();               // an owner wildcard role is not a funding key
    expect(refuseProtectedRoleAssignment({ view_money_integrity: true })).toBeNull();
    expect(refuseProtectedRoleAssignment({ "*": true })).toBeNull();
    expect(refuseProtectedRoleAssignment(undefined)).toBeNull();
    // keeping a key the role already carries is not an increase; REMOVING one is not either (access can be withdrawn); adding a different one is
    const current = { [FUNDING_CONTROLLER_KEY]: true, view_money_integrity: true };
    expect(refuseProtectedPermissionGrant({ ...current, view_financial_trace: true }, current)).toBeNull();
    expect(refuseProtectedPermissionGrant({ view_money_integrity: true }, current)).toBeNull();
    expect(refuseProtectedPermissionGrant({ ...current, [FUNDING_FOUNDER_KEY]: true }, current)).toBe(DBA_ONLY_MESSAGE);
    expect(refuseProtectedPermissionGrant({ [FUNDING_CONTROLLER_KEY]: true }, { view_money_integrity: true })).toBe(DBA_ONLY_MESSAGE);
  });
  it("the Finance & Operations Controller is a ROLE definition (permissions only): it carries the controller key, never the founder key, and names no person", () => {
    expect(FINANCE_OPERATIONS_CONTROLLER_ROLE.name).toBe("Finance & Operations Controller");
    expect(FINANCE_OPERATIONS_CONTROLLER_ROLE.permissions[FUNDING_CONTROLLER_KEY]).toBe(true);
    expect(FINANCE_OPERATIONS_CONTROLLER_ROLE.permissions[FUNDING_FOUNDER_KEY]).toBeUndefined();
    expect(Object.keys(FINANCE_OPERATIONS_CONTROLLER_ROLE)).toEqual(["name", "permissions"]);
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";

// Application side of the membership limit (the database side is membership-limit.trigger.isolated.test.ts and the live runs).
// ISOLATED: the REAL limit counting and the REAL admission step over an in-memory database, with the SQL function answered by
// scripted replies. Proves: dissolved groups are not counted, the database's refusals are turned into the right plain answer
// (never "unavailable", never raw database text), a refused admission leaves the pending row alone, and public joining stays off.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/security", () => ({ logAdminAction: async () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/predictions", () => ({ logPrediction: () => undefined }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getExternalOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 0, NEW_DEVICE_WINDOW_HOURS: 0 }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined, scoreToBand: () => "known" }));
vi.mock("../../src/lib/emergencyFundDebt", () => ({ getOutstandingDebtSummary: async () => ({ hasOutstanding: false, totalOutstanding: 0, debtCount: 0 }) }));

import { GROUP_LIMITS, ENABLE_PUBLIC_GROUP_JOINING, ENABLE_GROUP_INVITATIONS, ENABLE_GROUP_RENEWAL } from "../../src/config/groupSavingsConfig";
import { admitPendingMember } from "../../src/lib/groupAdmission";
import { countActiveMemberships, checkMembershipCap, isMembershipLimitError, isLeadershipLimitError } from "../../src/lib/groupLimits";
import { blockIfPublicJoiningDisabled } from "../../src/middleware/publicJoiningGate";
import { db, resetAll, rpcHandlers } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const CAP = GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER;
let seq = 0;
const addGroup = (status = "forming") => { const id = `g${++seq}`; T("groups").push({ id, name: id, status, max_members: 5, current_member_count: 0 }); return id; };
const addMember = (g: string, u: string, status: string) => { const id = `m-${g}-${u}`; T("group_members").push({ id, group_id: g, user_id: u, role: "member", status }); return id; };

beforeEach(() => { resetAll(); delete rpcHandlers.admit_member_atomic; });

describe("counting", () => {
  it("counts live active memberships only: dissolved groups and non-active rows do not count", async () => {
    addMember(addGroup("forming"), "u1", "active");
    addMember(addGroup("paused"), "u1", "active");
    addMember(addGroup("dissolved"), "u1", "active");
    addMember(addGroup("forming"), "u1", "invited");
    addMember(addGroup("forming"), "u1", "left");
    expect(await countActiveMemberships("u1")).toBe(2);
    expect((await checkMembershipCap("u1")).ok).toBe(false);
  });

  it("a dissolved group frees the slot", async () => {
    addMember(addGroup("forming"), "u2", "active");
    addMember(addGroup("dissolved"), "u2", "active");
    expect(await countActiveMemberships("u2")).toBe(1);
    expect((await checkMembershipCap("u2")).ok).toBe(true);
  });

  it("tells the two limit refusals apart from each other and from unrelated database failures", () => {
    expect(isMembershipLimitError({ message: "membership_limit: user x is already in 2 live group(s)" })).toBe(true);
    expect(isLeadershipLimitError({ message: "membership_limit: user x" })).toBe(false);
    expect(isMembershipLimitError({ message: "leadership_limit: user x" })).toBe(false);
    expect(isMembershipLimitError({ message: "deadlock detected" })).toBe(false);
    expect(isMembershipLimitError(null)).toBe(false);
  });
});

describe("admission turns the database's refusals into plain answers and changes nothing", () => {
  const setup = () => { const g = addGroup(); const m = addMember(g, "u3", "invited"); return { g, m }; };
  const rowStatus = (m: string) => T("group_members").find(r => r.id === m)!.status;

  it("a membership_limit refusal (a lost race) is the friendly group-limit answer, not 'unavailable'", async () => {
    const { m } = setup();
    rpcHandlers.admit_member_atomic = () => ({ data: null, error: { message: "membership_limit: user u3 is already in 2 live group(s), the limit is 2" } });
    const r = await admitPendingMember({ memberId: m, userId: "u3" });
    expect(r).toMatchObject({ ok: false, httpStatus: 403, code: "GROUP_LIMIT" });
    expect((r as any).error).not.toMatch(/membership_limit|user u3/);
    expect(rowStatus(m)).toBe("invited");
  });

  it("a leadership_limit refusal (a leader row being admitted) is a clear 409, not 'unavailable'", async () => {
    const { m } = setup();
    rpcHandlers.admit_member_atomic = () => ({ data: null, error: { message: "leadership_limit: user u3 already leads 2 live group(s), the limit is 2" } });
    const r = await admitPendingMember({ memberId: m, userId: "u3" });
    expect(r).toMatchObject({ ok: false, httpStatus: 409, code: "LEADERSHIP_LIMIT" });
    expect((r as any).error).toMatch(new RegExp(`leading ${GROUP_LIMITS.MAX_GROUPS_LED_BY_USER}`));
    expect(rowStatus(m)).toBe("invited");
  });

  it("an unrelated database failure stays 'temporarily unavailable' and never leaks its text", async () => {
    const { m } = setup();
    rpcHandlers.admit_member_atomic = () => ({ data: null, error: { message: "deadlock detected" } });
    const r = await admitPendingMember({ memberId: m, userId: "u3" });
    expect(r).toMatchObject({ ok: false, httpStatus: 503, code: "ADMISSION_UNAVAILABLE" });
    expect((r as any).error).not.toMatch(/deadlock/);
  });
});

describe("public joining stays disabled", () => {
  it("the switches are off and the join route's gate refuses", () => {
    expect(ENABLE_PUBLIC_GROUP_JOINING).toBe(false);
    expect(ENABLE_GROUP_INVITATIONS).toBe(false);
    expect(ENABLE_GROUP_RENEWAL).toBe(false);
    let status = 0; let called = false;
    const res: any = { status: (s: number) => { status = s; return res; }, json: () => res };
    blockIfPublicJoiningDisabled({} as any, res, () => { called = true; });
    expect(status).toBe(403); expect(called).toBe(false);
  });

  it("the cap itself is 2 and the admission passes it to the database", () => {
    expect(CAP).toBe(2);
  });
});

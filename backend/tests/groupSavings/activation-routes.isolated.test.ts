import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import express from "express";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";

// Route-level tests for group activation, group-size editing, the public-join gate, invitation acceptance and leader
// succession. ISOLATED: mounts the REAL /groups router, the REAL rule engine (enforceRules, rankPayoutOrder), the
// REAL payout ranking, cycle scheduling and admission logic over an in-memory database. Stubbed: side-effect
// services and the Emergency Fund debt lookup (policy out of scope). The atomic admission function is the contract
// mirror in tests/helpers/fakeAdmission.ts (its SQL still needs a test database; see that file).

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/ledger", async () => ({ ...(await import("../helpers/fakeMoney")).fakeLedger }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: (_t, k) => String(k) }) }));
vi.mock("../../src/lib/outcomes", () => ({ recordOutcome: async () => undefined }));
vi.mock("../../src/lib/fees", () => ({ calculateFee: async () => ({ feeAmount: 0, ruleId: "r" }) }));
vi.mock("../../src/lib/platformAccounts", () => ({ getChiubaOperatingAccount: async () => ({ id: "acct-operating" }) }));
vi.mock("../../src/lib/treasury", () => ({ triggerLiquidityEvent: () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
vi.mock("../../src/lib/referrals", () => ({ creditReferralRewardIfEligible: async () => undefined }));
vi.mock("../../src/lib/groupReputation", () => ({ computeGroupReputation: async () => ({}) }));
vi.mock("../../src/lib/groupMigration", () => ({ getOwnClaim: async () => null, confirmOwnClaim: async () => ({}), disputeOwnClaim: async () => ({}) }));
vi.mock("../../src/lib/codes", () => ({ generateUniqueCode: async () => "CODE" }));
vi.mock("../../src/lib/riskPolicy", () => ({ evaluateRiskPolicy: async () => ({ allowed: true }) }));
vi.mock("../../src/lib/predictions", () => ({ logPrediction: () => undefined }));
vi.mock("../../src/lib/backgroundTask", () => ({ runInBackground: () => undefined }));
vi.mock("../../src/lib/deviceBinding", () => ({ getNewDeviceRestriction: async () => null, getExternalOutflowSince: async () => 0, NEW_DEVICE_OUTFLOW_CAP: 0, NEW_DEVICE_WINDOW_HOURS: 0 }));
vi.mock("../../src/lib/trust", () => ({
  triggerTrust: async () => undefined,
  scoreToBand: (s: number) => (s >= 0.8 ? "elder" : s >= 0.6 ? "respected" : s >= 0.4 ? "trusted" : s >= 0.2 ? "known" : "emerging"),
}));
vi.mock("../../src/lib/emergencyFundDebt", async () => {
  const { db } = await import("../helpers/fakeMoney");
  return {
    getOutstandingDebtSummary: async (userId: string) => {
      const rows = ((db as any).group_emergency_fund_debts ?? []).filter((d: any) => d.user_id === userId && d.status !== "repaid");
      return { hasOutstanding: rows.length > 0, totalOutstanding: rows.length * 100, debtCount: rows.length };
    },
    reconcileEmergencyFundDebtsForCycle: async () => undefined, getOutstandingDebtsForMemberInGroup: async () => [], voluntarilyRepayDebt: async () => ({ ok: true }),
  };
});
vi.mock("../../src/middleware/auth", () => ({ authMiddleware: (req: any, _res: any, next: any) => { req.userId = req.headers["x-user"]; next(); } }));
vi.mock("../../src/middleware/maintenanceGate", () => ({ blockDuringMaintenance: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireBoundDevice", () => ({ requireBoundDevice: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requireDeviceSignature", () => ({ requireDeviceSignature: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/requirePinVerified", () => ({ requirePinVerified: (_q: any, _s: any, n: any) => n() }));   // the account-PIN gate has its own tests (tests/auth/pin-routes); these tests are about the money rules
vi.mock("../../src/middleware/requireRecentPin", () => ({ requireRecentPin: (_q: any, _s: any, n: any) => n() }));   // the PIN age gate has its own tests (tests/security/recent-pin and sensitive-action-guards)
vi.mock("../../src/middleware/requireTransactionAuthorisation", () => ({ requireTransactionAuthorisation: () => (_q: any, _s: any, n: any) => n() }));   // payment authorisation has its own tests; these tests are about the money rules
vi.mock("../../src/middleware/groupInvitationGate", () => ({ blockIfInvitationsDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/paidEarlyAccessGate", () => ({ blockIfPaidEarlyAccessDisabled: (_q: any, _s: any, n: any) => n() }));
vi.mock("../../src/middleware/rateLimiter", () => ({ earlyAccessLimiter: (_q: any, _s: any, n: any) => n() }));

import groupRoutes from "../../src/routes/groups";
import { GROUP_LIMITS } from "../../src/config/groupSavingsConfig";
import { db, resetAll, fakeSupabase, rpcHandlers } from "../helpers/fakeMoney";
import { installAdmitMemberAtomic } from "../helpers/fakeAdmission";

const T = (n: string): any[] => ((db as any)[n] ??= []);
let server: Server; let base: string;
beforeAll(async () => {
  const app = express(); app.use(express.json()); app.use("/groups", groupRoutes);
  await new Promise<void>(r => { server = app.listen(0, r); });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => { await new Promise(r => server.close(r)); });

const call = (method: string, path: string, user: string, body?: unknown) =>
  fetch(`${base}/groups${path}`, { method, headers: { "content-type": "application/json", "x-user": user }, body: body === undefined ? undefined : JSON.stringify(body) });

const USERS = ["lead", "m1", "m2", "m3", "m4"];
const SIX = [...USERS, "m5"];
function seedForming(opts: { members?: string[]; max?: number; planned?: number | null } = {}) {
  const members = opts.members ?? USERS;
  const max = opts.max ?? 5;
  resetAll();
  for (const t of ["groups", "group_members", "group_cycles", "group_cycle_contributions", "trust_engine", "group_behavior_metrics", "group_emergency_fund_debts", "group_migration_members"]) (db as any)[t] = [];
  T("groups").push({ id: "g1", name: "Ajo", status: "forming", max_members: max, current_member_count: members.length, total_cycles_planned: opts.planned === undefined ? max : opts.planned, contribution_frequency: "weekly", contribution_amount: 1000 });
  members.forEach((u, i) => {
    T("group_members").push({ id: `m-${u}`, group_id: "g1", user_id: u, role: u === "lead" ? "leader" : "member", status: "active", joined_at: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(), total_contributions_made: 0, total_contributions_missed: 0 });
    // distinct trust bands so the real ranking has a real answer (not a tie broken by the draw)
    T("trust_engine").push({ user_id: u, chiuba_trust_score: Math.max(0.05, 0.9 - i * 0.2) });   // distinct trust BANDS (elder, respected, trusted, known, emerging)
  });
}
const group = () => T("groups")[0];
const cycles = () => T("group_cycles").slice().sort((a, b) => a.cycle_number - b.cycle_number);
const nothingStarted = () => {
  expect(group().status).toBe("forming");
  expect(T("group_cycles")).toHaveLength(0);
  expect(T("group_cycle_contributions")).toHaveLength(0);
  expect(T("group_members").every(m => m.payout_position == null)).toBe(true);
};

beforeEach(() => {
  seedForming(); installAdmitMemberAtomic();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

describe("1. public joining is closed on every route that could admit by code or request", () => {
  it.each([
    ["POST", "/join", { inviteCode: "ABC" }],
    ["POST", "/join-request", { inviteCode: "ABC" }],
    ["POST", "/join-requests/some-member/approve", {}],
  ])("%s %s -> 403 PUBLIC_GROUP_JOINING_DISABLED", async (method, path, body) => {
    const res = await call(method, path, "outsider", body);
    expect(res.status).toBe(403);
    expect((await res.json()).code).toBe("PUBLIC_GROUP_JOINING_DISABLED");
  });

  it("an old group-wide invite code no longer reveals anything through the preview", async () => {
    group().invite_code = "OLDCODE1";
    const res = await call("GET", "/invite/OLDCODE1/preview", "outsider");
    expect(res.status).toBe(404);
  });
});

describe("2. activation commits a complete schedule or nothing", () => {
  it("activates a full group: one cycle per member, every recipient distinct and real, first cycle open for everyone, ranked by trust", async () => {
    const res = await call("POST", "/g1/activate", "lead");
    expect(res.status).toBe(200);
    expect(group()).toMatchObject({ status: "active", current_cycle: 1 });
    expect(cycles().map(c => c.cycle_number)).toEqual([1, 2, 3, 4, 5]);
    expect(cycles().map(c => c.payout_recipient_user_id)).toEqual(["lead", "m1", "m2", "m3", "m4"]);   // trust order, highest first
    expect(new Set(cycles().map(c => c.payout_recipient_user_id)).size).toBe(5);
    expect(cycles().every(c => c.payout_recipient_user_id)).toBe(true);
    expect(T("group_members").map(m => m.payout_position).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(T("group_cycle_contributions").filter(c => c.cycle_number === 1)).toHaveLength(5);
  });

  it("refuses a group short of its target (6 of 8) with a clear instruction, and writes nothing", async () => {
    seedForming({ members: SIX, max: 8 });
    const res = await call("POST", "/g1/activate", "lead");
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.code).toBe("ACTIVATION_SIZE_MISMATCH");
    expect(body.error).toMatch(/6 of 8 members/);
    expect(body.error).toMatch(/reduce the group size to 6/);
    nothingStarted();
  });

  it("a group below the minimum of 5 cannot be activated even if its target is lowered to match", async () => {
    seedForming({ members: USERS.slice(0, 4), max: 5 });
    expect((await call("PATCH", "/g1", "lead", { max_members: 4 })).status).toBe(400);    // below the minimum group size
    const res = await call("POST", "/g1/activate", "lead");
    expect(res.status).toBe(400); expect((await res.json()).error).toMatch(/at least 5/);
    nothingStarted();
  });

  it("refuses fewer than the minimum, a counter that disagrees with the real members, and planned cycles that disagree", async () => {
    seedForming({ members: USERS.slice(0, 3), max: 3, planned: 3 });
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(400);
    nothingStarted();

    seedForming(); group().current_member_count = 4;
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(400);
    nothingStarted();

    seedForming(); group().total_cycles_planned = 6;
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(400);
    nothingStarted();
  });

  it("refuses a group without exactly one leader", async () => {
    seedForming(); T("group_members").find(m => m.user_id === "m1")!.role = "leader";
    const res = await call("POST", "/g1/activate", "lead");
    expect((await res.json()).code).toBe("ACTIVATION_LEADER_MISMATCH");
    nothingStarted();
  });

  it("only the leader can activate", async () => {
    expect((await call("POST", "/g1/activate", "m1")).status).toBe(403);
    nothingStarted();
  });

  it("a second activation is refused and does not touch the committed schedule", async () => {
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(200);
    const before = JSON.stringify(cycles());
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(400);
    expect(JSON.stringify(cycles())).toBe(before);
  });

  it("two simultaneous activations produce exactly one schedule", async () => {
    const [a, b] = await Promise.all([call("POST", "/g1/activate", "lead"), call("POST", "/g1/activate", "lead")]);
    expect([a.status, b.status].filter(s => s === 200)).toHaveLength(1);
    expect(cycles()).toHaveLength(5);
    expect(T("group_cycle_contributions").filter(c => c.cycle_number === 1)).toHaveLength(5);
  });

  it("a failed schedule write rolls the whole activation back: the group is forming again, with nothing left over", async () => {
    const realFrom = fakeSupabase.from;
    const spy = vi.spyOn(fakeSupabase, "from").mockImplementation(((table: string) => {
      const b = realFrom(table);
      if (table === "group_cycles") b.insert = () => ({ then: (res: any) => Promise.resolve({ data: null, error: { message: "boom" } }).then(res) });
      return b;
    }) as any);
    const res = await call("POST", "/g1/activate", "lead");
    spy.mockRestore();
    expect(res.status).toBe(500);
    expect((await res.json()).code).toBe("ACTIVATION_FAILED");
    nothingStarted();
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(200);          // and a retry then works
  });

  it("a failure opening the first cycle also rolls back the schedule that was already written", async () => {
    const realFrom = fakeSupabase.from;
    const spy = vi.spyOn(fakeSupabase, "from").mockImplementation(((table: string) => {
      const b = realFrom(table);
      if (table === "group_cycle_contributions") b.upsert = () => ({ then: (res: any) => Promise.resolve({ data: null, error: { message: "boom" } }).then(res) });
      return b;
    }) as any);
    const res = await call("POST", "/g1/activate", "lead");
    spy.mockRestore();
    expect(res.status).toBe(500);
    nothingStarted();
  });
});

describe("3. changing the group's size before activation keeps the schedule in step", () => {
  it("a group created for 8 with 6 members: reducing the target to 6 updates max_members AND planned cycles together, and it then activates with 6 complete cycles", async () => {
    seedForming({ members: SIX, max: 8 });
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(400);               // waits while short
    const patch = await call("PATCH", "/g1", "lead", { max_members: 6 });
    expect(patch.status).toBe(200);
    expect(group()).toMatchObject({ max_members: 6, total_cycles_planned: 6 });
    expect((await call("POST", "/g1/activate", "lead")).status).toBe(200);
    expect(cycles()).toHaveLength(6);
    expect(cycles().every(c => c.payout_recipient_user_id)).toBe(true);
    expect(new Set(cycles().map(c => c.payout_recipient_user_id)).size).toBe(6);
    expect(T("group_members").map(m => m.payout_position).sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("refuses to set the target below the people already in the group, below the minimum, above the maximum, or non-whole", async () => {
    seedForming({ members: SIX, max: 8 });
    expect((await call("PATCH", "/g1", "lead", { max_members: 5 })).status).toBe(400);     // 6 members present
    expect((await call("PATCH", "/g1", "lead", { max_members: 3 })).status).toBe(400);
    expect((await call("PATCH", "/g1", "lead", { max_members: 21 })).status).toBe(400);
    expect((await call("PATCH", "/g1", "lead", { max_members: 5.5 })).status).toBe(400);
    expect((await call("PATCH", "/g1", "lead", { max_members: "6" })).status).toBe(400);
    expect(group()).toMatchObject({ max_members: 8, total_cycles_planned: 8 });
  });

  it("raising the target also raises the planned cycles", async () => {
    expect((await call("PATCH", "/g1", "lead", { max_members: 8 })).status).toBe(200);
    expect(group()).toMatchObject({ max_members: 8, total_cycles_planned: 8 });
  });

  it("once the group is active the size is locked and the committed schedule is not rewritten", async () => {
    await call("POST", "/g1/activate", "lead");
    const before = JSON.stringify(cycles());
    expect((await call("PATCH", "/g1", "lead", { max_members: 8 })).status).toBe(400);
    expect(group()).toMatchObject({ max_members: 5, total_cycles_planned: 5 });
    expect(JSON.stringify(cycles())).toBe(before);
  });

  it("only the leader can change the size, and a name-only edit does not touch the planned cycles", async () => {
    expect((await call("PATCH", "/g1", "m1", { max_members: 8 })).status).toBe(403);
    expect((await call("PATCH", "/g1", "lead", { name: "New name" })).status).toBe(200);
    expect(group()).toMatchObject({ name: "New name", max_members: 5, total_cycles_planned: 5 });
  });
});

describe("4. accepting an invitation through the route", () => {
  // An invitation comes from the group's link, so the group has an open one (made a minute before the invitation) issued by its leader.
  const invite = (user: string, groupId = "g1") => {
    if (!T("group_invitation_links").some(l => l.group_id === groupId && !l.revoked_at)) {
      const leader = T("group_members").find(m => m.group_id === groupId && m.role === "leader" && m.status === "active")?.user_id ?? "lead";
      T("group_invitation_links").push({ id: `lnk-${groupId}`, group_id: groupId, issued_by: leader, token_hash: "h".repeat(64), created_at: new Date(Date.now() - 60_000).toISOString(), expires_at: new Date(Date.now() + 3_600_000).toISOString(), max_uses: 5, use_count: 0, revoked_at: null });
    }
    T("group_members").push({ id: `inv-${user}-${groupId}`, group_id: groupId, user_id: user, role: "member", status: "invited", joined_at: new Date().toISOString() });
    return `inv-${user}-${groupId}`;
  };

  it("accepts: the person becomes active, the count rises by one, and a second accept is refused", async () => {
    seedForming({ members: USERS.slice(0, 4) });
    const id = invite("new");
    expect((await call("POST", `/invites/${id}/accept`, "new")).status).toBe(200);
    expect(T("group_members").find(m => m.id === id)!.status).toBe("active");
    expect(group().current_member_count).toBe(5);
    expect((await call("POST", `/invites/${id}/accept`, "new")).status).toBe(400);
    expect(group().current_member_count).toBe(5);
  });

  it("is refused when the group is full or already running, with the pending invitation left as it was", async () => {
    const id = invite("new");                                         // group already has 5 of 5
    const full = await call("POST", `/invites/${id}/accept`, "new");
    expect(full.status).toBe(400); expect((await full.json()).code).toBe("GROUP_FULL");
    seedForming({ members: USERS.slice(0, 4) }); group().status = "active";
    const id2 = invite("new");
    expect((await (await call("POST", `/invites/${id2}/accept`, "new")).json()).code).toBe("NOT_ACCEPTING");
    expect(T("group_members").find(m => m.id === id2)!.status).toBe("invited");
  });

  it("is refused at the membership limit", async () => {
    seedForming({ members: USERS.slice(0, 4) });
    for (let i = 0; i < GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER; i++) {
      T("groups").push({ id: `other${i}`, status: "forming", max_members: 5, current_member_count: 1 });
      T("group_members").push({ id: `o${i}`, group_id: `other${i}`, user_id: "new", role: "member", status: "active" });
    }
    const id = invite("new");
    const res = await call("POST", `/invites/${id}/accept`, "new");
    expect(res.status).toBe(403);
    expect(T("group_members").find(m => m.id === id)!.status).toBe("invited");
  });

  it("someone else cannot accept your invitation", async () => {
    seedForming({ members: USERS.slice(0, 4) });
    const id = invite("new");
    expect((await call("POST", `/invites/${id}/accept`, "intruder")).status).toBe(404);
  });

  it("fails closed (503) if the admission function is missing", async () => {
    seedForming({ members: USERS.slice(0, 4) });
    delete rpcHandlers.admit_member_atomic;
    const id = invite("new");
    expect((await call("POST", `/invites/${id}/accept`, "new")).status).toBe(503);
    expect(T("group_members").find(m => m.id === id)!.status).toBe("invited");
  });
});

describe("4b. invitations are by LINK only: there is no phone-number invitation", () => {
  it("POST /groups/:id/invite does not exist, even for the leader, and it does not look anyone up", async () => {
    seedForming({ members: USERS.slice(0, 3) });
    T("profiles").push({ user_id: "registered", phone_number: "08000000001" });
    const registered = await call("POST", "/g1/invite", "lead", { phoneNumber: "08000000001" });
    const unregistered = await call("POST", "/g1/invite", "lead", { phoneNumber: "08099999999" });
    expect(registered.status).toBe(404);
    expect(unregistered.status).toBe(404);
    expect(await registered.text()).toBe(await unregistered.text());           // identical: nothing reveals who is registered
    expect(T("group_members").filter(m => m.user_id === "registered")).toHaveLength(0);
  });

  it("no route on the groups router accepts a phone number to invite (static check of the router)", async () => {
    const stack: any[] = (groupRoutes as any).stack;
    const invitePaths = stack.filter(l => l.route).map(l => l.route.path as string).filter(p => /invit/i.test(p));
    expect(invitePaths).not.toContain("/:groupId/invite");
    expect(invitePaths.sort()).toEqual([
      "/:groupId/invitation-link", "/:groupId/invitation-links", "/:groupId/invitation-links/revoke", "/:groupId/invitations/:memberId/cancel",
      "/:groupId/invite-link/regenerate", "/invite-links/redeem", "/invite/:code/preview", "/invites/:memberId/accept", "/invites/:memberId/decline", "/invites/mine",
    ].sort());
  });
});

describe("4c. the group's invitation link through the real routes", () => {
  const seedOpen = () => { seedForming({ members: USERS.slice(0, 3) }); (db as any).group_invitation_links = []; T("profiles").push({ user_id: "lead", full_name: "Ada Leader", phone_number: "08000000000" }); };
  const generate = async (user = "lead", group = "g1") => call("POST", `/${group}/invitation-links`, user);
  const tokenOf = async (res: Response) => (await res.json()).token as string;
  const open = async (token: string, user: string) => (await call("POST", "/invite-links/redeem", user, { token }));

  it("only the leader generates; the response carries the link once and its cap; the status never shows it", async () => {
    seedOpen();
    expect((await generate("m1")).status).toBe(403);
    expect((await generate("outsider")).status).toBe(403);
    const res = await generate();
    expect(res.status).toBe(201);
    const body = await res.json();
    expect(body).toMatchObject({ success: true, maxAdmissions: 2 });          // 5 seats, 3 taken
    expect(body.path).toBe(`invite/${body.token}`);
    const status = await call("GET", "/g1/invitation-link", "lead");
    const text = await status.text();
    expect(status.status).toBe(200);
    expect(JSON.parse(text)).toMatchObject({ state: "active", link: { remaining: 2, admitted: 0 } });
    expect(text).not.toContain(body.token);
    expect((await call("GET", "/g1/invitation-link", "m1")).status).toBe(403);
  });

  it("generating again replaces the link: the old one is refused by every route, the new one works", async () => {
    seedOpen();
    const oldToken = await tokenOf(await generate());
    const newToken = await tokenOf(await generate());
    expect(newToken).not.toBe(oldToken);
    expect((await call("GET", `/invite/${oldToken}/preview`, "newbie")).status).toBe(410);
    expect((await open(oldToken, "newbie")).status).toBe(410);
    expect((await call("GET", `/invite/${newToken}/preview`, "newbie")).status).toBe(200);
    expect((await open(newToken, "newbie")).status).toBe(201);
  });

  it("two people use the same link and accept for themselves; the third is stopped by the cap; nobody is admitted by opening it", async () => {
    seedOpen();
    const token = await tokenOf(await generate());                              // cap 2
    const ids: Record<string, string> = {};
    for (const u of ["p1", "p2", "p3"]) { const r = await open(token, u); expect(r.status).toBe(201); ids[u] = (await r.json()).memberId; }
    expect(T("group_members").filter(m => m.status === "active")).toHaveLength(3);          // opening admitted nobody
    expect((await call("POST", `/invites/${ids.p1}/accept`, "p1")).status).toBe(200);
    expect((await call("POST", `/invites/${ids.p2}/accept`, "p2")).status).toBe(200);
    const third = await call("POST", `/invites/${ids.p3}/accept`, "p3");
    expect(third.status).toBe(410); expect((await third.json()).code).toBe("LINK_USED");
    expect(T("group_members").find(m => m.id === ids.p3)!.status).toBe("invited");
    expect(T("groups")[0].current_member_count).toBe(5);
    expect((await call("POST", `/invites/${ids.p1}/accept`, "p1")).status).toBe(400);       // not admitted twice
  });

  it("a recipient's list names the group's CURRENT leader and real terms, and says when an invitation can no longer be accepted", async () => {
    seedOpen();
    Object.assign(T("groups")[0], { contribution_amount: 7500, contribution_frequency: "weekly", total_cycles_planned: 5, start_date: "2026-12-01", payout_order_type: "rotation" });
    const token = await tokenOf(await generate());
    await open(token, "p1");
    const before = (await (await call("GET", "/invites/mine", "p1")).json()).invites[0];
    expect(before).toMatchObject({ groupName: "Ajo", invitedByName: "Ada Leader", contributionAmount: 7500, frequency: "weekly", totalCycles: 5, startDate: "2026-12-01", payoutOrder: "rotation", spotsLeft: 2, canAccept: true });
    expect(JSON.stringify(before)).not.toContain("08000000000");
    await call("POST", "/g1/invitation-links/revoke", "lead");
    const after = (await (await call("GET", "/invites/mine", "p1")).json()).invites[0];
    expect(after).toMatchObject({ canAccept: false, closedCode: "LINK_REVOKED" });
  });

  it("handing leadership over revokes the former leader's link", async () => {
    seedOpen();
    const token = await tokenOf(await generate());
    rpcHandlers.transfer_group_leadership_atomic = () => ({ data: "ok", error: null });
    const res = await call("POST", "/g1/transfer-leadership", "lead", { newLeaderUserId: "m1" });
    expect(res.status).toBe(200);
    expect(T("group_invitation_links").every(l => l.revoked_at)).toBe(true);
    expect((await open(token, "newbie")).status).toBe(410);
    delete rpcHandlers.transfer_group_leadership_atomic;
  });

  it("the preview is public-safe: the group's terms and the leader's name, no phone number, no member list", async () => {
    seedOpen();
    Object.assign(T("groups")[0], { contribution_amount: 2000, contribution_frequency: "daily" });
    const token = await tokenOf(await generate());
    const res = await call("GET", `/invite/${token}/preview`, "newbie");
    const text = await res.text();
    expect(res.status).toBe(200);
    expect(JSON.parse(text)).toMatchObject({ success: true, groupName: "Ajo", leaderName: "Ada Leader", contributionAmount: 2000, frequency: "daily", spotsLeft: 2 });
    for (const secret of ["08000000000", "m1", "m2", "balance"]) expect(text).not.toContain(secret);
  });
});

describe("5. leader succession respects the rules", () => {
  it("when the leader leaves, the first-ranked member who is ALLOWED to lead takes over (one already leading the maximum is skipped)", async () => {
    // m1 outranks m2 but already leads the maximum number of groups elsewhere.
    for (let i = 0; i < GROUP_LIMITS.MAX_GROUPS_LED_BY_USER; i++) {
      T("groups").push({ id: `led${i}`, status: "active", max_members: 5, current_member_count: 5 });
      T("group_members").push({ id: `l${i}`, group_id: `led${i}`, user_id: "m1", role: "leader", status: "active" });
    }
    let args: any = null;
    rpcHandlers.leave_group_with_succession_atomic = (a: any) => { args = a; return { data: "ok", error: null }; };
    const res = await call("POST", "/g1/leave", "lead");
    expect(res.status).toBe(200);
    expect((await res.json()).newLeaderUserId).toBe("m2");
    expect(args.p_successor_member_id).toBe("m-m2");
    delete rpcHandlers.leave_group_with_succession_atomic;
  });

  it("if nobody is allowed to take over, the leader cannot leave", async () => {
    for (const u of USERS.slice(1)) {
      T("group_emergency_fund_debts").push({ id: `d-${u}`, user_id: u, status: "outstanding" });
    }
    rpcHandlers.leave_group_with_succession_atomic = () => ({ data: "ok", error: null });
    const res = await call("POST", "/g1/leave", "lead");
    expect(res.status).toBe(400);
    delete rpcHandlers.leave_group_with_succession_atomic;
  });

  it("handing leadership to someone already at the leadership limit is refused", async () => {
    for (let i = 0; i < GROUP_LIMITS.MAX_GROUPS_LED_BY_USER; i++) {
      T("groups").push({ id: `led${i}`, status: "active", max_members: 5, current_member_count: 5 });
      T("group_members").push({ id: `l${i}`, group_id: `led${i}`, user_id: "m3", role: "leader", status: "active" });
    }
    rpcHandlers.transfer_group_leadership_atomic = () => ({ data: "ok", error: null });
    const res = await call("POST", "/g1/transfer-leadership", "lead", { newLeaderUserId: "m3" });
    expect(res.status).toBe(403);
    delete rpcHandlers.transfer_group_leadership_atomic;
  });
});

describe("5b. the leadership limit counts LIVE groups: a dissolved group does not consume a slot", () => {
  const leadElsewhere = (user: string, statuses: string[]) => statuses.forEach((status, i) => {
    T("groups").push({ id: `${user}-led${i}`, status, max_members: 5, current_member_count: 5 });
    T("group_members").push({ id: `${user}-l${i}`, group_id: `${user}-led${i}`, user_id: user, role: "leader", status: "active" });
  });

  it("handing leadership to someone who leads two groups, one of them dissolved, is allowed", async () => {
    leadElsewhere("m3", ["active", "dissolved"]);
    let args: any = null;
    rpcHandlers.transfer_group_leadership_atomic = (a: any) => { args = a; return { data: "ok", error: null }; };
    const res = await call("POST", "/g1/transfer-leadership", "lead", { newLeaderUserId: "m3" });
    expect(res.status).toBe(200);
    expect(args.p_to_member_id).toBe("m-m3");
    delete rpcHandlers.transfer_group_leadership_atomic;
  });

  it("a third leader row does not help: two live groups plus one dissolved is still at the limit", async () => {
    leadElsewhere("m3", ["active", "forming", "dissolved"]);
    rpcHandlers.transfer_group_leadership_atomic = () => ({ data: "ok", error: null });
    expect((await call("POST", "/g1/transfer-leadership", "lead", { newLeaderUserId: "m3" })).status).toBe(403);
    delete rpcHandlers.transfer_group_leadership_atomic;
  });

  it("dissolution frees a slot: refused while both groups are live, allowed once one is dissolved, member rows untouched", async () => {
    leadElsewhere("m3", ["active", "active"]);
    rpcHandlers.transfer_group_leadership_atomic = () => ({ data: "ok", error: null });
    expect((await call("POST", "/g1/transfer-leadership", "lead", { newLeaderUserId: "m3" })).status).toBe(403);
    const rowsBefore = JSON.stringify(T("group_members"));
    T("groups").find(g => g.id === "m3-led0").status = "dissolved";                         // what dissolving changes: only the group
    expect(JSON.stringify(T("group_members"))).toBe(rowsBefore);                           // history preserved
    expect((await call("POST", "/g1/transfer-leadership", "lead", { newLeaderUserId: "m3" })).status).toBe(200);
    delete rpcHandlers.transfer_group_leadership_atomic;
  });

  it("when the leader leaves, a top-ranked member whose only 'second group' is dissolved is NOT skipped", async () => {
    leadElsewhere("m1", ["active", "dissolved"]);
    let args: any = null;
    rpcHandlers.leave_group_with_succession_atomic = (a: any) => { args = a; return { data: "ok", error: null }; };
    const res = await call("POST", "/g1/leave", "lead");
    expect(res.status).toBe(200);
    expect(args.p_successor_member_id).toBe("m-m1");
    delete rpcHandlers.leave_group_with_succession_atomic;
  });
});

describe("5c. the database's last-resort leadership cap: a refusal after the pre-check is reported plainly, and a real failure still is not", () => {
  const REFUSAL = { data: null, error: { message: "leadership_limit: user m3 already leads 2 live group(s), the limit is 2" } };
  const REAL_FAILURE = { data: null, error: { message: "connection reset" } };
  const noOtherLeaders = () => T("group_members").filter(m => m.role === "leader" && m.status === "active").map(m => m.user_id);

  it("transfer-leadership: a refusal is a 409 that says nothing changed, not a generic 500", async () => {
    rpcHandlers.transfer_group_leadership_atomic = () => REFUSAL;
    const res = await call("POST", "/g1/transfer-leadership", "lead", { newLeaderUserId: "m3" });
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/already leading/); expect(body.error).toMatch(/Nothing was changed/);
    expect(body.error).not.toMatch(/leadership_limit/);                   // the raw database text never reaches the caller
    expect(noOtherLeaders()).toEqual(["lead"]);                            // the fake RPC changed nothing, as the real one rolls back whole
    delete rpcHandlers.transfer_group_leadership_atomic;
  });

  it("transfer-leadership: a genuine failure is still a 500", async () => {
    rpcHandlers.transfer_group_leadership_atomic = () => REAL_FAILURE;
    const res = await call("POST", "/g1/transfer-leadership", "lead", { newLeaderUserId: "m3" });
    expect(res.status).toBe(500); expect((await res.json()).error).toBe("Failed to transfer leadership");
    delete rpcHandlers.transfer_group_leadership_atomic;
  });

  it("leave: a refusal of the chosen successor is a 409 and the leader is still the leader", async () => {
    rpcHandlers.leave_group_with_succession_atomic = () => REFUSAL;
    const res = await call("POST", "/g1/leave", "lead");
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/already leading/); expect(body.error).not.toMatch(/leadership_limit/);
    expect(T("group_members").find(m => m.user_id === "lead")!.status).toBe("active");
    expect(T("group_members").find(m => m.user_id === "lead")!.role).toBe("leader");
    delete rpcHandlers.leave_group_with_succession_atomic;
  });

  it("leave: a genuine failure is still a 500", async () => {
    rpcHandlers.leave_group_with_succession_atomic = () => REAL_FAILURE;
    const res = await call("POST", "/g1/leave", "lead");
    expect(res.status).toBe(500); expect((await res.json()).error).toBe("Failed to leave group");
    delete rpcHandlers.leave_group_with_succession_atomic;
  });

  const CREATE = { name: "New Ajo", contributionAmount: 1000, frequency: "weekly", maxMembers: 5, startDate: "2026-12-01" };
  it("create: a refusal is a 409 about the creator, not a 500 that leaks the database message", async () => {
    rpcHandlers.create_group_with_pool = () => REFUSAL;
    const res = await call("POST", "/create", "lead", CREATE);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.error).toMatch(/You're already leading/); expect(body.error).not.toMatch(/leadership_limit|m3/);
    delete rpcHandlers.create_group_with_pool;
  });

  it("create: a genuine failure is still a 500", async () => {
    rpcHandlers.create_group_with_pool = () => REAL_FAILURE;
    const res = await call("POST", "/create", "lead", CREATE);
    expect(res.status).toBe(500); expect((await res.json()).error).toMatch(/Failed to create group/);
    delete rpcHandlers.create_group_with_pool;
  });
});

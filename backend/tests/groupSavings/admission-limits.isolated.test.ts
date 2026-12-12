import { describe, it, expect, vi, beforeEach } from "vitest";

// Admission, membership/leadership limits and invitation links. ISOLATED: runs the REAL rule engine (enforceRules),
// the REAL limit counting, the REAL admission step and the REAL invitation-link logic over an in-memory database.
// Stubbed: side-effect services, and the Emergency Fund debt LOOKUP (its policy is out of scope; the stub only reads
// the debt table so the tests can show the gate applies on every admission path).
//
// What this proves: the application's decisions on every path, and that it calls the atomic admission function and
// handles each answer. What it does NOT prove: that the SQL function (supabase/migrations/20261028120000_admit_member_
// atomic.sql) is correct or that Postgres locks serialise truly concurrent requests. The concurrency tests use a
// contract mirror of that function (tests/helpers/fakeAdmission.ts). The SQL still needs a test database.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "evt" }) }));
vi.mock("../../src/lib/auditReliable", () => ({ newAuditKey: () => "adm:test-key", auditAsync: () => undefined, auditIntentFirst: async () => ({ ok: true }), auditCompletion: async () => undefined,
  auditBestEffort: async (a: unknown) => { (((db as any).__admin_actions) ??= []).push(a); } }));   // Stage 3 Batch 3: migration audit rows now go through auditBestEffort
vi.mock("../../src/lib/security", async () => {
  const { db } = await import("../helpers/fakeMoney");
  return { logAdminAction: async (a: unknown) => { (((db as any).__admin_actions) ??= []).push(a); } };   // recorded so tests can see the audit entry
});
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined, getGroupComposition: async () => ({}) }));
vi.mock("../../src/lib/groupMembership", () => ({ removeDefaultingMember: async () => undefined }));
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
  return { getOutstandingDebtSummary: async (userId: string) => {
    const rows = ((db as any).group_emergency_fund_debts ?? []).filter((d: any) => d.user_id === userId && d.status !== "repaid");
    return { hasOutstanding: rows.length > 0, totalOutstanding: rows.length * 100, debtCount: rows.length };
  } };
});

import { GROUP_LIMITS, INVITATION_LINK } from "../../src/config/groupSavingsConfig";
import { enforceRules } from "../../src/lib/rules";
import { admitPendingMember } from "../../src/lib/groupAdmission";
import { checkMembershipCap, checkLeadershipCap } from "../../src/lib/groupLimits";
import { createInvitationLink, getInvitationLinkStatus, previewInvitationLink, redeemInvitationLink, revokeInvitationLinks, revokeLinksIssuedBy, cancelPendingInvitation, acceptInvitation, invitationAccess, hashToken } from "../../src/lib/groupInvitationLinks";
import { linkMember, confirmOwnClaim, resolveLeader } from "../../src/lib/groupMigration";
import { blockIfPublicJoiningDisabled } from "../../src/middleware/publicJoiningGate";
import { db, resetAll, faults } from "../helpers/fakeMoney";
import { installAdmitMemberAtomic, removeAdmitMemberAtomic } from "../helpers/fakeAdmission";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const MAXG = GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER;
const MAXLED = GROUP_LIMITS.MAX_GROUPS_LED_BY_USER;

let seq = 0;
function addGroup(over: Record<string, unknown> = {}) {
  const id = `g${++seq}`;
  T("groups").push({ id, name: `Group ${id}`, status: "forming", max_members: 5, current_member_count: 0, total_cycles_planned: 5, contribution_frequency: "weekly", ...over });
  return id;
}
function addMember(groupId: string, userId: string, status: string, role = "member") {
  const id = `m-${groupId}-${userId}`;
  T("group_members").push({ id, group_id: groupId, user_id: userId, role, status });
  if (status === "active") { const g = T("groups").find(x => x.id === groupId)!; g.current_member_count = (g.current_member_count ?? 0) + 1; }
  return id;
}
const row = (id: string) => T("group_members").find(m => m.id === id);
const grp = (id: string) => T("groups").find(g => g.id === id)!;

beforeEach(() => {
  resetAll(); seq = 0;
  for (const t of ["groups", "group_members", "group_invitation_links", "trust_engine", "group_emergency_fund_debts", "group_migration_checkpoints", "group_migration_members", "profiles"]) (db as any)[t] = [];
  installAdmitMemberAtomic();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

// ── 1. Public joining is off ───────────────────────────────────────────────────────────────────────────────────────
describe("1. self-service joining is disabled", () => {
  it("the gate answers 403 with a clear code and does not call the route", () => {
    let status = 0; let body: any; let nextCalled = false;
    blockIfPublicJoiningDisabled({} as any, { status: (s: number) => { status = s; return { json: (b: unknown) => { body = b; } }; } } as any, () => { nextCalled = true; });
    expect(nextCalled).toBe(false);
    expect(status).toBe(403);
    expect(body.code).toBe("PUBLIC_GROUP_JOINING_DISABLED");
  });
});

// ── 2. Membership and leadership limits ────────────────────────────────────────────────────────────────────────────────
describe("2. limits come from the one configuration and apply on every admission path", () => {
  it("counts only ACTIVE memberships (pending, left and completed do not count)", async () => {
    for (let i = 0; i < MAXG + 2; i++) addMember(addGroup(), "u", i % 3 === 0 ? "invited" : i % 3 === 1 ? "left" : "completed");
    expect((await checkMembershipCap("u")).ok).toBe(true);
  });

  it("accepting an invitation is refused at the membership limit, and the invitation stays pending", async () => {
    for (let i = 0; i < MAXG; i++) addMember(addGroup(), "u", "active");
    const target = addGroup(); const m = addMember(target, "u", "invited");
    const r = await admitPendingMember({ memberId: m, userId: "u" });
    expect(r).toMatchObject({ ok: false, httpStatus: 403 });
    expect(row(m).status).toBe("invited");
    expect(grp(target).current_member_count).toBe(0);
  });

  it("accepting is allowed just under the limit, activates the member and raises the count by one", async () => {
    for (let i = 0; i < MAXG - 1; i++) addMember(addGroup(), "u", "active");
    const target = addGroup(); const m = addMember(target, "u", "invited");
    expect(await admitPendingMember({ memberId: m, userId: "u" })).toEqual({ ok: true });
    expect(row(m).status).toBe("active");
    expect(grp(target).current_member_count).toBe(1);
  });

  it("the Emergency Fund debt gate applies on acceptance (policy unchanged; the gate is simply reached)", async () => {
    const target = addGroup(); const m = addMember(target, "u", "invited");
    T("group_emergency_fund_debts").push({ id: "d1", user_id: "u", status: "outstanding" });
    const r = await admitPendingMember({ memberId: m, userId: "u" });
    expect(r).toMatchObject({ ok: false, httpStatus: 403, code: "RULE_BLOCKED" });
    expect(row(m).status).toBe("invited");
  });

  it("refuses when the group is full, is not forming, or the invitation is not pending or not theirs", async () => {
    const full = addGroup({ max_members: 5, current_member_count: 5 }); const a = addMember(full, "u", "invited");
    expect(await admitPendingMember({ memberId: a, userId: "u" })).toMatchObject({ ok: false, code: "GROUP_FULL" });
    const live = addGroup({ status: "active" }); const b = addMember(live, "u", "invited");
    expect(await admitPendingMember({ memberId: b, userId: "u" })).toMatchObject({ ok: false, code: "NOT_ACCEPTING" });
    const open = addGroup(); const c = addMember(open, "u", "invited");
    expect(await admitPendingMember({ memberId: c, userId: "someone-else" })).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await admitPendingMember({ memberId: c, userId: "u" })).toEqual({ ok: true });
    expect(await admitPendingMember({ memberId: c, userId: "u" })).toMatchObject({ ok: false, code: "NOT_PENDING" });   // no duplicate acceptance
    expect(grp(open).current_member_count).toBe(1);
  });

  it("fails CLOSED if the database function is missing: refused with 503 and nothing changes", async () => {
    removeAdmitMemberAtomic();
    const g = addGroup(); const m = addMember(g, "u", "invited");
    expect(await admitPendingMember({ memberId: m, userId: "u" })).toMatchObject({ ok: false, httpStatus: 503, code: "ADMISSION_UNAVAILABLE" });
    expect(row(m).status).toBe("invited");
    expect(grp(g).current_member_count).toBe(0);
  });

  it("two requests at once for the last place in the limit: exactly one is admitted (contract-level; see header)", async () => {
    for (let i = 0; i < MAXG - 1; i++) addMember(addGroup(), "u", "active");
    const m1 = addMember(addGroup(), "u", "invited"); const m2 = addMember(addGroup(), "u", "invited");
    const results = await Promise.all([admitPendingMember({ memberId: m1, userId: "u" }), admitPendingMember({ memberId: m2, userId: "u" })]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(T("group_members").filter(m => m.user_id === "u" && m.status === "active")).toHaveLength(MAXG);
  });

  it("two requests at once for the last seat in a group: exactly one person is admitted", async () => {
    const g = addGroup({ max_members: 5, current_member_count: 4 });
    const a = addMember(g, "a", "invited"); const b = addMember(g, "b", "invited");
    grp(g).current_member_count = 4;
    const results = await Promise.all([admitPendingMember({ memberId: a, userId: "a" }), admitPendingMember({ memberId: b, userId: "b" })]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(grp(g).current_member_count).toBe(5);
  });

  it("group_create is refused at the membership limit (it was only checked at join) and at the leadership limit", async () => {
    T("trust_engine").push({ user_id: "c", chiuba_trust_score: 0.7 });
    for (let i = 0; i < MAXG; i++) addMember(addGroup(), "c", "active");           // members, not leaders
    const r1 = await enforceRules("c", "group_create", { amount: 1000 });
    expect(r1.allowed).toBe(false); expect(r1.reason).toMatch(/already in/);

    resetAllGroups();
    T("trust_engine").push({ user_id: "c", chiuba_trust_score: 0.7 });
    for (let i = 0; i < MAXLED; i++) addMember(addGroup(), "c", "active", "leader");
    const r2 = await enforceRules("c", "group_create", { amount: 1000 });
    expect(r2.allowed).toBe(false);

    resetAllGroups();
    T("trust_engine").push({ user_id: "c", chiuba_trust_score: 0.7 });
    expect((await enforceRules("c", "group_create", { amount: 1000 })).allowed).toBe(true);   // control: nothing in the way
  });

  it("becoming a leader (hand-over, succession, migration) is refused at the leadership limit", async () => {
    for (let i = 0; i < MAXLED; i++) addMember(addGroup(), "x", "active", "leader");
    const r = await enforceRules("x", "group_lead_transfer", { groupId: "any" });
    expect(r.allowed).toBe(false); expect(r.reason).toMatch(/already leading/);
    expect((await checkLeadershipCap("x")).ok).toBe(false);
    expect((await enforceRules("fresh", "group_lead_transfer", { groupId: "any" })).allowed).toBe(true);
  });

  it("the limits can be changed in the one configuration: the messages and checks follow GROUP_LIMITS", async () => {
    for (let i = 0; i < MAXG; i++) addMember(addGroup(), "u", "active");
    const r = await enforceRules("u", "group_join", { groupId: "g" });
    expect(r.allowed).toBe(false);
    expect(r.reason).toContain(String(GROUP_LIMITS.MAX_ACTIVE_GROUPS_PER_USER));
  });
});

function resetAllGroups() { for (const t of ["groups", "group_members", "trust_engine", "group_emergency_fund_debts"]) (db as any)[t] = []; }

// ── 3. The group's invitation link ─────────────────────────────────────────────────────────────────────────────────────
// One reusable link per group, valid for 24 hours. Opening it creates a pending invitation and reserves nothing; a "use" of the
// link is a successful admission, claimed at acceptance. Capacity and the membership limit are decided by the (contract-mirror)
// admission function, exactly as for any other admission.
describe("3. the group's invitation link", () => {
  const DAY = 86_400_000;
  async function leaderGroup(over: Record<string, unknown> = {}) { const g = addGroup(over); addMember(g, "leader", "active", "leader"); return g; }
  async function gen(g: string, leader = "leader") { const r = await createInvitationLink({ groupId: g, leaderUserId: leader }); if (!r.ok) throw new Error(`generate failed: ${r.code}`); return r; }
  const links = (g: string) => T("group_invitation_links").filter(l => l.group_id === g);
  const openLinks = (g: string) => links(g).filter(l => !l.revoked_at);
  async function openAs(token: string, userId: string) { const r = await redeemInvitationLink({ token, userId }); if (!r.ok) throw new Error(`redeem failed: ${r.code}`); return r.memberId; }
  const accept = (memberId: string, userId: string) => acceptInvitation({ memberId, userId });
  // Time passes: the invitation was made before the link was replaced, by more than a millisecond.
  const ageInvitation = (memberId: string, ms = 5_000) => { row(memberId).joined_at = new Date(Date.now() - ms).toISOString(); };

  // ---- generating, replacing, who may ----------------------------------------------------------------------------------
  it("only the group's active leader can generate, see, revoke or cancel; members, outsiders and a former leader cannot", async () => {
    const g = await leaderGroup(); addMember(g, "member", "active");
    for (const who of ["member", "stranger"]) {
      expect(await createInvitationLink({ groupId: g, leaderUserId: who })).toMatchObject({ ok: false, httpStatus: 403 });
      expect(await getInvitationLinkStatus({ groupId: g, leaderUserId: who })).toMatchObject({ ok: false, httpStatus: 403 });
      expect(await revokeInvitationLinks({ groupId: g, leaderUserId: who })).toMatchObject({ ok: false, httpStatus: 403 });
      expect(await cancelPendingInvitation({ groupId: g, memberId: "x", leaderUserId: who })).toMatchObject({ ok: false, httpStatus: 403 });
    }
    row(`m-${g}-leader`).role = "member";                                    // leadership moves on
    expect(await createInvitationLink({ groupId: g, leaderUserId: "leader" })).toMatchObject({ ok: false, httpStatus: 403, code: "NOT_LEADER" });
  });

  it("a group has ONE active link: generating again replaces it and the old link stops working", async () => {
    const g = await leaderGroup();
    const first = await gen(g);
    const second = await gen(g);
    expect(second.token).not.toBe(first.token);
    expect(links(g)).toHaveLength(2); expect(openLinks(g)).toHaveLength(1);
    expect(openLinks(g)[0].token_hash).toBe(hashToken(second.token));
    expect(await redeemInvitationLink({ token: first.token, userId: "a" })).toMatchObject({ ok: false, httpStatus: 410, code: "LINK_REVOKED" });
    expect(await previewInvitationLink(first.token)).toMatchObject({ ok: false, code: "LINK_REVOKED" });
    expect(await redeemInvitationLink({ token: second.token, userId: "a" })).toMatchObject({ ok: true });
  });

  it("two generations at the same moment still leave exactly one live link", async () => {
    const g = await leaderGroup();
    const results = await Promise.all([createInvitationLink({ groupId: g, leaderUserId: "leader" }), createInvitationLink({ groupId: g, leaderUserId: "leader" })]);
    expect(results.some(r => r.ok)).toBe(true);
    expect(openLinks(g)).toHaveLength(1);
    const winner = results.find(r => r.ok && hashToken(r.token) === openLinks(g)[0].token_hash);
    expect(winner).toBeTruthy();                                              // the surviving link is one a caller was actually given
    for (const r of results) if (!r.ok) expect(r.code).toBe("LINK_CONFLICT");
  });

  it("if the database refuses a second open link (its one-open-link-per-group index), that is reported as a clear conflict, not a failure", async () => {
    const g = await leaderGroup();
    faults.failInsert = { table: "group_invitation_links", code: "23505", message: "duplicate key value violates unique constraint \"uq_group_invitation_links_one_open_per_group\"" };
    const r = await createInvitationLink({ groupId: g, leaderUserId: "leader" });
    expect(r).toMatchObject({ ok: false, httpStatus: 409, code: "LINK_CONFLICT" });
    expect((r as any).error).not.toMatch(/duplicate key|uq_group/);                  // the database's wording never reaches the leader
    faults.failInsert = { table: "group_invitation_links", code: "XX000", message: "boom" };
    expect(await createInvitationLink({ groupId: g, leaderUserId: "leader" })).toMatchObject({ ok: false, httpStatus: 500, code: "CREATE_FAILED" });   // any other failure stays a failure
  });

  it("different groups get different links, and a link only ever reaches its own group", async () => {
    const a = await leaderGroup({ name: "Alpha" }); const b = addGroup({ name: "Beta" }); addMember(b, "leaderB", "active", "leader");
    const la = await gen(a); const lb = await gen(b, "leaderB");
    expect(la.token).not.toBe(lb.token);
    expect(openLinks(a)).toHaveLength(1); expect(openLinks(b)).toHaveLength(1);
    const memberId = await openAs(la.token, "newbie");
    expect(row(memberId).group_id).toBe(a);
    expect(T("group_members").filter(m => m.user_id === "newbie" && m.group_id === b)).toHaveLength(0);
    await gen(a);                                                            // replacing A's link does not touch B's
    expect(openLinks(b)).toHaveLength(1);
    expect(await redeemInvitationLink({ token: lb.token, userId: "other" })).toMatchObject({ ok: true, groupId: b });
  });

  it("the link is a random token; only its hash is stored; it lasts 24 hours; no personal data is in it or in the record", async () => {
    const g = await leaderGroup();
    const l = await gen(g);
    expect(l.path).toBe(`invite/${l.token}`);
    expect(l.token.length).toBeGreaterThanOrEqual(40);
    expect(new Set([(await gen(g)).token, (await gen(g)).token, (await gen(g)).token]).size).toBe(3);   // not predictable or repeated
    const stored = openLinks(g)[0];
    expect(links(g).every(x => x.token_hash.length === 64 && !JSON.stringify(x).includes(l.token))).toBe(true);
    expect(JSON.stringify(stored)).not.toMatch(/phone|name|email/i);
    const lifetime = new Date(stored.expires_at).getTime() - new Date(stored.created_at).getTime();
    expect(lifetime).toBe(INVITATION_LINK.TTL_HOURS * 3_600_000);
    expect(INVITATION_LINK.TTL_HOURS).toBe(24);
  });

  it("the link's cap is the group's free capacity when it is made, never above the ceiling; it cannot be unlimited", async () => {
    const g = await leaderGroup({ max_members: 5 }); addMember(g, "m2", "active");          // 2 of 5 taken
    const l = await gen(g);
    expect(l.maxAdmissions).toBe(3); expect(openLinks(g)[0].max_uses).toBe(3);
    const big = await leaderGroup({ max_members: 500 });
    const lb = await gen(big);
    expect(lb.maxAdmissions).toBeLessThanOrEqual(INVITATION_LINK.MAX_ADMISSIONS_CEILING);
    expect(lb.maxAdmissions).toBe(INVITATION_LINK.MAX_ADMISSIONS_CEILING);
  });

  it("no link can be made for a group that is full or already running", async () => {
    const full = await leaderGroup({ current_member_count: 5 }); grp(full).current_member_count = 5;
    expect(await createInvitationLink({ groupId: full, leaderUserId: "leader" })).toMatchObject({ ok: false, code: "GROUP_FULL" });
    const live = await leaderGroup({ status: "active" });
    expect(await createInvitationLink({ groupId: live, leaderUserId: "leader" })).toMatchObject({ ok: false, code: "NOT_ACCEPTING" });
  });

  it("the leader's view: none, active, expired, exhausted, revoked; it never contains the link itself", async () => {
    const g = await leaderGroup();
    expect(await getInvitationLinkStatus({ groupId: g, leaderUserId: "leader" })).toMatchObject({ ok: true, state: "none" });
    const l = await gen(g);
    const active = await getInvitationLinkStatus({ groupId: g, leaderUserId: "leader" });
    expect(active).toMatchObject({ ok: true, state: "active", link: { maxAdmissions: 4, admitted: 0, remaining: 4 } });
    expect(JSON.stringify(active)).not.toContain(l.token);
    openLinks(g)[0].use_count = openLinks(g)[0].max_uses;
    expect(await getInvitationLinkStatus({ groupId: g, leaderUserId: "leader" })).toMatchObject({ state: "exhausted" });
    openLinks(g)[0].use_count = 0; openLinks(g)[0].expires_at = new Date(Date.now() - 1000).toISOString();
    expect(await getInvitationLinkStatus({ groupId: g, leaderUserId: "leader" })).toMatchObject({ state: "expired" });
    await revokeInvitationLinks({ groupId: g, leaderUserId: "leader" });
    expect(await getInvitationLinkStatus({ groupId: g, leaderUserId: "leader" })).toMatchObject({ state: "none" });
  });

  // ---- opening, previewing, accepting --------------------------------------------------------------------------------------
  it("opening the link creates a pending invitation for that account: the person is NOT a member, nothing is used up, no seat is held", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const r = await redeemInvitationLink({ token, userId: "newbie" });
    expect(r).toMatchObject({ ok: true, replay: false, groupId: g });
    expect(T("group_members").find(x => x.user_id === "newbie")).toMatchObject({ status: "invited", role: "member", group_id: g });
    expect(grp(g).current_member_count).toBe(1);                              // only the leader
    expect(openLinks(g)[0].use_count).toBe(0);
    expect(await redeemInvitationLink({ token, userId: "newbie" })).toMatchObject({ ok: true, replay: true });   // re-tap is harmless
    expect(T("group_members").filter(x => x.user_id === "newbie")).toHaveLength(1);
  });

  it("several people open the SAME link and each accepts for themselves", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const ids: Record<string, string> = {};
    for (const u of ["a", "b", "c"]) ids[u] = await openAs(token, u);
    expect(openLinks(g)).toHaveLength(1);                                     // one link served all three
    expect(await accept(ids.a, "a")).toEqual({ ok: true });
    expect(row(ids.b).status).toBe("invited");                                // a accepting changed nobody else
    expect(await accept(ids.b, "b")).toEqual({ ok: true });
    expect(await accept(ids.c, "c")).toEqual({ ok: true });
    expect(["a", "b", "c"].map(u => row(ids[u]).status)).toEqual(["active", "active", "active"]);
    expect(grp(g).current_member_count).toBe(4);
    expect(openLinks(g)[0].use_count).toBe(3);                                // a use is an admission
  });

  it("nobody can accept for someone else, and a recipient cannot be admitted twice to the same group", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const id = await openAs(token, "a");
    expect(await accept(id, "someone-else")).toMatchObject({ ok: false, code: "NOT_FOUND" });
    expect(await accept(id, "a")).toEqual({ ok: true });
    expect(await accept(id, "a")).toMatchObject({ ok: false, code: "NOT_PENDING" });              // no duplicate acceptance
    expect(await redeemInvitationLink({ token, userId: "a" })).toMatchObject({ ok: false, code: "ALREADY_MEMBER" });
    expect(T("group_members").filter(x => x.user_id === "a" && x.group_id === g)).toHaveLength(1);
    expect(grp(g).current_member_count).toBe(2);
    expect(openLinks(g)[0].use_count).toBe(1);
  });

  it("someone who opens the link and never accepts, or declines, uses none of it", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    await openAs(token, "ignored"); const d = await openAs(token, "declines"); const ok = await openAs(token, "joins");
    T("group_members").splice(T("group_members").findIndex(x => x.id === d), 1);   // decline deletes the pending row
    expect(await accept(ok, "joins")).toEqual({ ok: true });
    expect(openLinks(g)[0].use_count).toBe(1);
  });

  it("a pending invitation reserves no seat: with one seat left, the first to accept gets it and the DATABASE refuses the other", async () => {
    const g = await leaderGroup({ max_members: 5, current_member_count: 4 }); grp(g).current_member_count = 4;
    const { token } = await gen(g);
    expect(openLinks(g)[0].max_uses).toBe(1);                                  // made when one seat was free
    openLinks(g)[0].max_uses = 3;                                              // seats can also fill through other routes after a link is made; then only the database stands between the second person and an overfull group
    const a = await openAs(token, "a"); const b = await openAs(token, "b");   // both can open it: neither is holding the seat
    expect(await accept(b, "b")).toEqual({ ok: true });
    expect(await accept(a, "a")).toMatchObject({ ok: false, code: "GROUP_FULL" });
    expect(row(a).status).toBe("invited");                                    // stays pending, not admitted
    expect(openLinks(g)[0].use_count).toBe(1);                                // the refused attempt handed its use back
    expect(grp(g).current_member_count).toBe(5);
  });

  it("with the link's natural cap (one seat left, cap 1) the second person is stopped by the link and nothing is overfilled", async () => {
    const g = await leaderGroup({ max_members: 5, current_member_count: 4 }); grp(g).current_member_count = 4;
    const { token } = await gen(g);
    const a = await openAs(token, "a"); const b = await openAs(token, "b");
    const results = await Promise.all([accept(a, "a"), accept(b, "b")]);
    expect(results.filter(r => r.ok)).toHaveLength(1);
    expect(results.find(r => !r.ok)).toMatchObject({ ok: false, code: "LINK_USED" });
    expect(grp(g).current_member_count).toBe(5);
  });

  it("when several people accept at once the group is never overfilled and the link never admits more than its cap", async () => {
    const g = await leaderGroup({ max_members: 5 }); addMember(g, "m2", "active");     // 2 of 5: three seats
    const { token } = await gen(g);
    const users = ["a", "b", "c", "d", "e", "f"];
    const ids = await Promise.all(users.map(u => openAs(token, u)));
    const results = await Promise.all(users.map((u, i) => accept(ids[i], u)));
    expect(results.filter(r => r.ok)).toHaveLength(3);
    expect(grp(g).current_member_count).toBe(5);
    expect(T("group_members").filter(x => x.group_id === g && x.status === "active")).toHaveLength(5);
    expect(openLinks(g)[0].use_count).toBe(3);                                // refused attempts released theirs
    for (const r of results) if (!r.ok) expect(["GROUP_FULL", "LINK_USED"]).toContain(r.code);
  });

  it("the link's own cap holds even when the group has more room than the cap", async () => {
    const g = await leaderGroup({ max_members: 5 });                          // four seats
    const { token } = await gen(g);
    openLinks(g)[0].max_uses = 2;
    const users = ["a", "b", "c", "d"];
    const ids = await Promise.all(users.map(u => openAs(token, u)));
    const results = await Promise.all(users.map((u, i) => accept(ids[i], u)));
    expect(results.filter(r => r.ok)).toHaveLength(2);
    expect(results.filter(r => !r.ok).every(r => !r.ok && r.code === "LINK_USED")).toBe(true);
    expect(grp(g).current_member_count).toBe(3);
  });

  it("the membership limit is enforced when they accept: refused at the limit, the invitation stays pending, the link use is handed back", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const id = await openAs(token, "u");                                      // under the limit when they opened it
    for (let i = 0; i < MAXG; i++) addMember(addGroup(), "u", "active");      // ...and at it by the time they accept
    const r = await accept(id, "u");
    expect(r).toMatchObject({ ok: false, httpStatus: 403 });
    expect(row(id).status).toBe("invited");
    expect(openLinks(g)[0].use_count).toBe(0);
    expect(grp(g).current_member_count).toBe(1);
  });

  it("the same person cannot get round the limit by opening links of several groups: only MAX groups admit them", async () => {
    const groups = [];
    for (let i = 0; i < MAXG + 1; i++) { const g = await leaderGroup(); groups.push({ g, ...(await gen(g)) }); }
    const ids = await Promise.all(groups.map(x => openAs(x.token, "u")));
    const results = await Promise.all(ids.map(id => accept(id, "u")));
    expect(results.filter(r => r.ok)).toHaveLength(MAXG);
    expect(T("group_members").filter(x => x.user_id === "u" && x.status === "active")).toHaveLength(MAXG);
  });

  // ---- links that must be refused -------------------------------------------------------------------------------------------
  it("an unknown or malformed link is refused safely and creates nothing", async () => {
    const g = await leaderGroup(); await gen(g);
    expect(await redeemInvitationLink({ token: "x".repeat(43), userId: "a" })).toMatchObject({ ok: false, httpStatus: 404, code: "INVALID_LINK" });
    expect(await redeemInvitationLink({ token: "short", userId: "a" })).toMatchObject({ ok: false, httpStatus: 404 });
    expect(await previewInvitationLink("x".repeat(43))).toMatchObject({ ok: false, code: "INVALID_LINK" });
    expect(T("group_members").filter(m => m.user_id === "a")).toHaveLength(0);
  });

  it("no refusal ever contains the link token or its hash, whatever the reason", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const pending = await openAs(token, "early");
    const seen: unknown[] = [];
    const sweep = async (userId: string) => { seen.push(await redeemInvitationLink({ token, userId }), await previewInvitationLink(token)); };
    seen.push(await redeemInvitationLink({ token: token + "x", userId: "bad" }), await previewInvitationLink(token.slice(0, 25) + "!"));   // invalid
    openLinks(g)[0].expires_at = new Date(Date.now() - 1000).toISOString(); await sweep("a"); seen.push(await accept(pending, "early"));       // expired
    openLinks(g)[0].expires_at = new Date(Date.now() + 86_400_000).toISOString();
    openLinks(g)[0].use_count = openLinks(g)[0].max_uses; await sweep("b"); seen.push(await accept(pending, "early"));                       // exhausted
    openLinks(g)[0].use_count = 0;
    for (let i = 0; i < MAXG; i++) addMember(addGroup(), "busy", "active"); seen.push(await redeemInvitationLink({ token, userId: "busy" }));   // rule-blocked
    await revokeInvitationLinks({ groupId: g, leaderUserId: "leader" }); await sweep("c"); seen.push(await accept(pending, "early"));          // revoked
    const hash = hashToken(token);
    expect(seen.length).toBeGreaterThanOrEqual(10);
    for (const r of seen) { const s = JSON.stringify(r); expect(s).not.toContain(token); expect(s).not.toContain(hash); expect(s).not.toContain(token.slice(0, 16)); }
  });

  it("after 24 hours the link is expired for opening, previewing AND accepting; the leader can then make a new one", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const pending = await openAs(token, "early");                             // opened it while it was valid
    openLinks(g)[0].expires_at = new Date(Date.now() - 1000).toISOString();    // the 24 hours are up
    expect(await redeemInvitationLink({ token, userId: "late" })).toMatchObject({ ok: false, httpStatus: 410, code: "LINK_EXPIRED" });
    expect(await previewInvitationLink(token)).toMatchObject({ ok: false, code: "LINK_EXPIRED" });
    expect(await accept(pending, "early")).toMatchObject({ ok: false, httpStatus: 410, code: "LINK_EXPIRED" });
    expect(row(pending).status).toBe("invited"); expect(grp(g).current_member_count).toBe(1);
    const fresh = await gen(g);                                               // the leader can replace it after expiry
    expect(openLinks(g)).toHaveLength(1);
    expect(await redeemInvitationLink({ token: fresh.token, userId: "late" })).toMatchObject({ ok: true });
  });

  it("revoking stops the link and the invitations it produced, before expiry; the leader can then generate a replacement", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const pending = await openAs(token, "a");
    expect(await revokeInvitationLinks({ groupId: g, leaderUserId: "leader" })).toMatchObject({ ok: true, revoked: 1 });
    expect(await redeemInvitationLink({ token, userId: "b" })).toMatchObject({ ok: false, httpStatus: 410, code: "LINK_REVOKED" });
    expect(await previewInvitationLink(token)).toMatchObject({ ok: false, code: "LINK_REVOKED" });
    expect(await accept(pending, "a")).toMatchObject({ ok: false, httpStatus: 410, code: "LINK_REVOKED" });
    expect(row(pending).status).toBe("invited");
    const replacement = await gen(g);
    expect(await redeemInvitationLink({ token: replacement.token, userId: "b" })).toMatchObject({ ok: true });
  });

  it("regenerating also closes the invitations the OLD link produced; people must open the new link", async () => {
    const g = await leaderGroup();
    const old = await gen(g);
    const pending = await openAs(old.token, "a");
    ageInvitation(pending);
    const fresh = await gen(g);
    expect(await accept(pending, "a")).toMatchObject({ ok: false, httpStatus: 410, code: "LINK_REVOKED" });
    const again = await openAs(fresh.token, "a");                             // same person, new link
    expect(again).toBe(pending);                                              // their one row, reused
    expect(await accept(again, "a")).toEqual({ ok: true });
    expect(T("group_members").filter(m => m.user_id === "a")).toHaveLength(1);
  });

  it("a link that has admitted its cap is refused for opening, previewing and accepting", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const pending = await openAs(token, "a");
    openLinks(g)[0].use_count = openLinks(g)[0].max_uses;
    expect(await redeemInvitationLink({ token, userId: "b" })).toMatchObject({ ok: false, httpStatus: 410, code: "LINK_USED" });
    expect(await previewInvitationLink(token)).toMatchObject({ ok: false, code: "LINK_USED" });
    expect(await accept(pending, "a")).toMatchObject({ ok: false, code: "LINK_USED" });
    expect(row(pending).status).toBe("invited");
  });

  // ---- losing leadership --------------------------------------------------------------------------------------------------
  it("a leader who loses leadership can no longer issue invitations, and the link they issued stops working", async () => {
    const g = await leaderGroup(); addMember(g, "next", "active");
    const { token } = await gen(g);
    const pending = await openAs(token, "a");
    row(`m-${g}-leader`).role = "member"; row(`m-${g}-next`).role = "leader";      // leadership is handed over
    expect(await createInvitationLink({ groupId: g, leaderUserId: "leader" })).toMatchObject({ ok: false, httpStatus: 403 });
    expect(await revokeInvitationLinks({ groupId: g, leaderUserId: "leader" })).toMatchObject({ ok: false, httpStatus: 403 });
    expect(await redeemInvitationLink({ token, userId: "b" })).toMatchObject({ ok: false, httpStatus: 410, code: "LINK_REVOKED" });
    expect(await previewInvitationLink(token)).toMatchObject({ ok: false, code: "LINK_REVOKED" });
    expect(await accept(pending, "a")).toMatchObject({ ok: false, code: "LINK_REVOKED" });
    expect(openLinks(g)).toHaveLength(0);                                      // noticed and revoked, not just refused
    const mine = await gen(g, "next");                                         // the new leader issues their own
    expect(await redeemInvitationLink({ token: mine.token, userId: "b" })).toMatchObject({ ok: true });
  });

  it("the routes revoke a departing leader's links explicitly (and the check above holds even if they did not)", async () => {
    const g = await leaderGroup(); addMember(g, "next", "active");
    await gen(g);
    await revokeLinksIssuedBy(g, "next");                                      // someone else's: untouched
    expect(openLinks(g)).toHaveLength(1);
    await revokeLinksIssuedBy(g, "leader");
    expect(openLinks(g)).toHaveLength(0);
  });

  // ---- what is shown, what is not -----------------------------------------------------------------------------------------
  it("the preview shows the group's real terms and the leader's name, and nothing private; it admits nobody and uses nothing", async () => {
    const g = await leaderGroup({ name: "Ajo Alpha", contribution_amount: 5000, contribution_frequency: "weekly", total_cycles_planned: 8, max_members: 8, start_date: "2026-12-01", payout_order_type: "rotation" });
    addMember(g, "m2", "active"); addMember(g, "m3", "active");
    T("profiles").push({ user_id: "leader", full_name: "Ada Obi", profile_image_url: "https://img/ada.png", phone_number: "08011112222", email: "ada@x.com" });
    T("profiles").push({ user_id: "m2", full_name: "Private Member", phone_number: "08099998888" });
    const { token } = await gen(g);
    const p = await previewInvitationLink(token);
    if (!p.ok) throw new Error(p.code);
    expect(p.preview).toEqual({
      groupName: "Ajo Alpha", leaderName: "Ada Obi", leaderAvatarUrl: "https://img/ada.png",
      contributionAmount: 5000, frequency: "weekly", totalCycles: 8, startDate: "2026-12-01", payoutOrder: "rotation",
      memberCount: 3, maxMembers: 8, spotsLeft: 5, status: "forming", expiresAt: openLinks(g)[0].expires_at,
    });
    const json = JSON.stringify(p);
    for (const secret of ["08011112222", "08099998888", "ada@x.com", "Private Member", "m2", "m3", "balance", "account"]) expect(json).not.toContain(secret);
    expect(T("group_members").filter(x => x.status === "invited")).toHaveLength(0);
    expect(openLinks(g)[0].use_count).toBe(0);
  });

  it("each group's preview shows that group's own terms", async () => {
    const a = await leaderGroup({ name: "Alpha", contribution_amount: 1000, contribution_frequency: "daily" });
    const b = addGroup({ name: "Beta", contribution_amount: 20000, contribution_frequency: "monthly" }); addMember(b, "lb", "active", "leader");
    const pa = await previewInvitationLink((await gen(a)).token); const pb = await previewInvitationLink((await gen(b, "lb")).token);
    if (!pa.ok || !pb.ok) throw new Error();
    expect([pa.preview.groupName, pa.preview.contributionAmount, pa.preview.frequency]).toEqual(["Alpha", 1000, "daily"]);
    expect([pb.preview.groupName, pb.preview.contributionAmount, pb.preview.frequency]).toEqual(["Beta", 20000, "monthly"]);
  });

  it("a link cannot be used to get round admission rules: limit, debt, existing member, full or running group", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    for (let i = 0; i < MAXG; i++) addMember(addGroup(), "busy", "active");
    expect(await redeemInvitationLink({ token, userId: "busy" })).toMatchObject({ ok: false, httpStatus: 403, code: "RULE_BLOCKED" });
    T("group_emergency_fund_debts").push({ id: "d", user_id: "owes", status: "outstanding" });
    expect(await redeemInvitationLink({ token, userId: "owes" })).toMatchObject({ ok: false, code: "RULE_BLOCKED" });
    addMember(g, "already", "active");
    expect(await redeemInvitationLink({ token, userId: "already" })).toMatchObject({ ok: false, code: "ALREADY_MEMBER" });
    grp(g).current_member_count = grp(g).max_members;
    expect(await redeemInvitationLink({ token, userId: "late" })).toMatchObject({ ok: false, code: "GROUP_FULL" });
    grp(g).current_member_count = 1; grp(g).status = "active";
    expect(await redeemInvitationLink({ token, userId: "late" })).toMatchObject({ ok: false, code: "NOT_ACCEPTING" });
    expect(openLinks(g)[0].use_count).toBe(0);
  });

  it("a person who left earlier is re-invited on their existing row, not duplicated", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const old = addMember(g, "back", "left");
    const r = await redeemInvitationLink({ token, userId: "back" });
    expect(r).toMatchObject({ ok: true, memberId: old });
    expect(T("group_members").filter(m => m.user_id === "back")).toHaveLength(1);
    expect(row(old).status).toBe("invited");
  });

  it("the leader can cancel a pending invitation (for example a forwarded link), but not an active member", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const id = await openAs(token, "wrongPerson");
    expect(await cancelPendingInvitation({ groupId: g, memberId: id, leaderUserId: "leader" })).toEqual({ ok: true });
    expect(row(id).status).toBe("removed");
    expect(await accept(id, "wrongPerson")).toMatchObject({ ok: false, code: "NOT_PENDING" });
    const active = addMember(g, "solid", "active");
    expect(await cancelPendingInvitation({ groupId: g, memberId: active, leaderUserId: "leader" })).toMatchObject({ ok: false, code: "NOT_PENDING" });
  });

  it("invitations that do NOT come from the link (a migration claim, a renewal) are not tied to it", async () => {
    const g = await leaderGroup();                                              // no link at all
    const migrated = addMember(g, "viaMigration", "invited"); row(migrated).migration_checkpoint_id = "cp";
    expect(await accept(migrated, "viaMigration")).toEqual({ ok: true });
    const g2 = await leaderGroup(); T("group_rotations").push({ group_id: g2, rotation_number: 2, start_cycle: 6, status: "forming" });
    const renewal = addMember(g2, "reconfirms", "invited");
    expect(await accept(renewal, "reconfirms")).toEqual({ ok: true });
    // control: the same row in an ordinary first-rotation group, with no link, is refused
    const g3 = await leaderGroup(); const stray = addMember(g3, "stray", "invited");
    expect(await accept(stray, "stray")).toMatchObject({ ok: false, code: "LINK_REVOKED" });
  });

  it("the recipient's list says which invitations can still be accepted, without exposing anything else", async () => {
    const g = await leaderGroup();
    const { token } = await gen(g);
    const id = await openAs(token, "a");
    const m = row(id);
    const asRow = { id, group_id: g, user_id: "a", status: "invited", joined_at: m.joined_at ?? null, migration_checkpoint_id: null };
    expect(await invitationAccess(asRow)).toEqual({ open: true });
    await revokeInvitationLinks({ groupId: g, leaderUserId: "leader" });
    expect(await invitationAccess(asRow)).toMatchObject({ open: false, code: "LINK_REVOKED" });
  });
});

// ── 4. Migration admission ───────────────────────────────────────────────────────────────────────────────────────────────
describe("4. migration members go through the same admission rules", () => {
  function seedMigration() {
    T("group_migration_checkpoints").push({ id: "cp", status: "pending_member_confirmation", group_id: "mg", name: "Ajo", total_members: 5, external_cycle_count_completed: 0, designated_leader_user_id: "lead" });
    T("groups").push({ id: "mg", name: "Ajo", status: "forming", max_members: 5, current_member_count: 0, total_cycles_planned: 5, migration_checkpoint_id: "cp", contribution_frequency: "weekly" });
    ["lead", "u1"].forEach((u, i) => {
      T("group_migration_members").push({ id: `c-${u}`, checkpoint_id: "cp", user_id: null, phone: `080${u}`, assigned_payout_position: i + 1, claimed_payout_received: false, member_confirmed: false, dispute_flag: false, excluded: false });
      T("profiles").push({ user_id: u, kyc_tier: 1, kyc_status: "tier1_verified" }); T("kyc_profiles").push({ user_id: u, kyc_tier: 1, kyc_status: "tier1_verified" });
    });
  }

  it("linking a person who is at the membership limit is refused with the reason", async () => {
    seedMigration();
    for (let i = 0; i < MAXG; i++) addMember(addGroup(), "u1", "active");
    const r = await linkMember("cp", "c-u1", "u1", "admin");
    expect(r).toMatchObject({ ok: false }); expect((r as any).error).toMatch(/already in/);
    expect(T("group_members").filter(m => m.group_id === "mg")).toHaveLength(0);
  });

  it("confirming becomes active atomically WITHOUT raising the member count a second time", async () => {
    seedMigration();
    await linkMember("cp", "c-u1", "u1", "admin");
    T("groups").find(g => g.id === "mg")!.current_member_count = 1;                  // linkMember counted them
    expect(await confirmOwnClaim("u1", "cp")).toEqual({ ok: true });
    expect(T("group_members").find(m => m.user_id === "u1" && m.group_id === "mg")!.status).toBe("active");
    expect(grp("mg").current_member_count).toBe(1);
    expect(T("group_migration_members").find(c => c.id === "c-u1")!.member_confirmed).toBe(true);
  });

  it("confirming is refused at the limit (it reached it between linking and confirming) and the claim stays unconfirmed", async () => {
    seedMigration();
    await linkMember("cp", "c-u1", "u1", "admin");
    for (let i = 0; i < MAXG; i++) addMember(addGroup(), "u1", "active");
    const r = await confirmOwnClaim("u1", "cp");
    expect(r).toMatchObject({ ok: false });
    expect(T("group_migration_members").find(c => c.id === "c-u1")!.member_confirmed).toBe(false);
    expect(T("group_members").find(m => m.user_id === "u1" && m.group_id === "mg")!.status).toBe("invited");
  });

  it("designating a leader who already leads the maximum number of groups is refused", async () => {
    seedMigration();
    for (let i = 0; i < MAXLED; i++) addMember(addGroup(), "lead", "active", "leader");
    const r = await resolveLeader("cp", "lead", "admin");
    expect(r).toMatchObject({ ok: false }); expect((r as any).error).toMatch(/already leading/);
    expect(T("group_migration_checkpoints")[0].designated_leader_user_id).toBe("lead");   // unchanged from the seed; not re-written
  });

  // Re-designating after members were linked: "old" leads now, "lead" is being made leader. The 1st group_members update is the
  // demotion, the 2nd the promotion (the database's leadership-cap trigger can refuse the promotion when this request raced another).
  function seedRedesignation() {
    seedMigration();
    T("group_migration_checkpoints")[0].designated_leader_user_id = "old";
    T("group_members").push({ id: "m-old", group_id: "mg", user_id: "old", role: "leader", status: "active", migration_checkpoint_id: "cp" });
    T("group_members").push({ id: "m-lead", group_id: "mg", user_id: "lead", role: "member", status: "invited", migration_checkpoint_id: "cp" });
  }
  const roleOf = (id: string) => T("group_members").find(m => m.id === id)!.role;
  const LIMIT_MSG = "leadership_limit: user lead already leads 2 live group(s), the limit is 2";

  it("control: re-designating swaps the leader and records the new designation", async () => {
    seedRedesignation();
    const r = await resolveLeader("cp", "lead", "admin");
    expect(r).toMatchObject({ ok: true });
    expect(roleOf("m-old")).toBe("member"); expect(roleOf("m-lead")).toBe("leader");
    expect(T("group_migration_checkpoints")[0].designated_leader_user_id).toBe("lead");
  });

  it("the database refuses the promotion (a race past the pre-check): the previous leader and designation are put back and the caller is told", async () => {
    seedRedesignation();
    faults.failUpdate = { table: "group_members", nth: 2, seen: 0, message: LIMIT_MSG };
    const r = await resolveLeader("cp", "lead", "admin");
    expect(r).toMatchObject({ ok: false }); expect((r as any).error).toMatch(/already leading/); expect((r as any).error).not.toMatch(/leadership_limit/);
    expect(roleOf("m-old")).toBe("leader");                                  // never left leaderless while reporting success
    expect(roleOf("m-lead")).toBe("member");
    expect(T("group_members").filter(m => m.group_id === "mg" && m.role === "leader")).toHaveLength(1);
    expect(T("group_migration_checkpoints")[0].designated_leader_user_id).toBe("old");
  });

  it("any other failure of the promotion is also reported and also leaves the previous leader in place", async () => {
    seedRedesignation();
    faults.failUpdate = { table: "group_members", nth: 2, seen: 0, message: "connection reset" };
    const r = await resolveLeader("cp", "lead", "admin");
    expect(r).toMatchObject({ ok: false }); expect((r as any).error).toMatch(/Nothing was changed/);
    expect(roleOf("m-old")).toBe("leader"); expect(roleOf("m-lead")).toBe("member");
    expect(T("group_migration_checkpoints")[0].designated_leader_user_id).toBe("old");
  });

  it("if putting the previous leader back ALSO fails, the caller is told the group may be leaderless (not 'nothing was changed') and an audit entry records it", async () => {
    seedRedesignation();
    (db as any).__admin_actions = [];
    faults.failUpdate = { table: "group_members", nth: [2, 3], seen: 0, message: LIMIT_MSG };   // the promotion is refused, then the restore fails too
    const r = await resolveLeader("cp", "lead", "admin");
    expect(r).toMatchObject({ ok: false });
    expect((r as any).error).toMatch(/may have no leader/); expect((r as any).error).not.toMatch(/Nothing was changed/);
    expect(T("group_members").filter(m => m.group_id === "mg" && m.role === "leader")).toHaveLength(0);   // the truth the message now tells
    expect(T("group_migration_checkpoints")[0].designated_leader_user_id).toBe("old");                    // designation still put back
    const audit = (db as any).__admin_actions.find((a: any) => a.actionType === "migrate_group_leader_restore_failed");
    expect(audit).toMatchObject({ actorId: "admin", targetEntityId: "cp" });
    expect(audit.afterState).toMatchObject({ groupId: "mg", attemptedLeaderUserId: "lead", previousLeaderUserId: "old", demotedMemberIds: ["m-old"] });
  });

  it("a failed demotion changes nothing and is reported", async () => {
    seedRedesignation();
    faults.failUpdate = { table: "group_members", nth: 1, seen: 0, message: "connection reset" };
    const r = await resolveLeader("cp", "lead", "admin");
    expect(r).toMatchObject({ ok: false });
    expect(roleOf("m-old")).toBe("leader"); expect(roleOf("m-lead")).toBe("member");
    expect(T("group_migration_checkpoints")[0].designated_leader_user_id).toBe("old");
  });
});

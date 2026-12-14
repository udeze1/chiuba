import { describe, it, expect, vi, beforeEach } from "vitest";

// Admin group freeze/unfreeze, PROPOSED logic (src/lib/groupFreeze.ts; no route calls it yet, see docs/ADMIN_GROUP_FREEZE_PROPOSAL.md).
// ISOLATED over an in-memory database. Pins: only an active group freezes (to the EXISTING status 'paused'); unfreeze only returns a
// paused, admin-frozen group to active and can never activate a forming, completed or dissolved group; every write is checked and a
// failure part-way restores the earlier writes, so the caller can notify members only after a real freeze.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));

import { freezeGroup, unfreezeGroup } from "../../src/lib/groupFreeze";
import { db, resetAll, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const G = "g1"; const ADMIN = "admin1"; const ORG = "org1";
const p = { groupId: G, actorId: ADMIN, orgId: ORG, reason: "investigation" };
const group = () => T("groups").find(g => g.id === G);
const adminState = () => T("group_admin_state").filter(s => s.group_id === G);
const actions = () => T("group_admin_actions");

function seed(status: string, state?: string) {
  resetAll();
  for (const t of ["groups", "group_admin_state", "group_admin_actions"]) (db as any)[t] = [];
  T("groups").push({ id: G, name: "Ajo", status });
  if (state) T("group_admin_state").push({ id: "s1", group_id: G, org_id: ORG, status: state });
}
/** Make one table's write fail the way a database would (`op` is the builder method that starts the write). */
function failing(table: string, op: "insert" | "update") {
  const real = fakeSupabase.from;
  (fakeSupabase as any).from = (t: string) => {
    const b: any = real(t);
    if (t !== table) return b;
    const chain: any = { eq: () => chain, select: () => chain, then: (r: any) => r({ data: null, error: { message: "boom", code: "XX000" } }) };
    return new Proxy(b, { get: (target, k) => (k === op ? () => chain : target[k]) });
  };
  return () => { (fakeSupabase as any).from = real; };
}
beforeEach(() => { vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("freeze", () => {
  it("an active group becomes paused (an existing status), the freeze is recorded, and the audit row says what changed", async () => {
    seed("active");
    const r = await freezeGroup(p);
    expect(r).toEqual({ ok: true, groupName: "Ajo" });
    expect(group().status).toBe("paused");
    expect(adminState()).toHaveLength(1); expect(adminState()[0].status).toBe("frozen");
    expect(actions()).toHaveLength(1);
    expect(actions()[0]).toMatchObject({ action_type: "freeze_group", before_state: { status: "active" }, reason: "investigation" });
  });

  it.each(["forming", "paused", "completed", "dissolved"])("a %s group is refused and nothing is written", async (status) => {
    seed(status);
    const r = await freezeGroup(p);
    expect(r).toMatchObject({ ok: false, httpStatus: 409 });
    expect(group().status).toBe(status); expect(adminState()).toHaveLength(0); expect(actions()).toHaveLength(0);
  });

  it("an unknown group is a 404", async () => {
    seed("active"); expect(await freezeGroup({ ...p, groupId: "nope" })).toMatchObject({ ok: false, httpStatus: 404 });
  });

  it("freezing again updates the one admin-state row, it does not add a second", async () => {
    seed("active", "active");
    await freezeGroup(p);
    expect(adminState()).toHaveLength(1); expect(adminState()[0].status).toBe("frozen");
  });

  it("if the group changes between the read and the status change, it reports 409 and writes nothing else", async () => {
    seed("active");
    const real = fakeSupabase.from; let groupCalls = 0;
    (fakeSupabase as any).from = (t: string) => { if (t === "groups" && ++groupCalls === 2) group().status = "dissolved"; return real(t); };   // 1st call = the read, 2nd = the compare-and-set
    try { expect(await freezeGroup(p)).toMatchObject({ ok: false, httpStatus: 409 }); } finally { (fakeSupabase as any).from = real; }
    expect(group().status).toBe("dissolved"); expect(adminState()).toHaveLength(0); expect(actions()).toHaveLength(0);
  });

  it("if recording the freeze fails, the group is put back to active, no audit row is left, and the caller is told it FAILED (so no member is notified)", async () => {
    seed("active");
    const restore = failing("group_admin_state", "insert");
    try { expect(await freezeGroup(p)).toMatchObject({ ok: false, httpStatus: 500 }); } finally { restore(); }
    expect(group().status).toBe("active"); expect(actions()).toHaveLength(0);
  });

  it("if the audit row cannot be written, the group is put back to active and the admin state is not left 'frozen'", async () => {
    seed("active");
    const restore = failing("group_admin_actions", "insert");
    try { expect(await freezeGroup(p)).toMatchObject({ ok: false, httpStatus: 500 }); } finally { restore(); }
    expect(group().status).toBe("active");
    expect(adminState().every(s => s.status !== "frozen")).toBe(true);
  });

  it("if the status change itself fails, nothing is written", async () => {
    seed("active");
    const restore = failing("groups", "update");
    try { expect(await freezeGroup(p)).toMatchObject({ ok: false, httpStatus: 500 }); } finally { restore(); }
    expect(group().status).toBe("active"); expect(adminState()).toHaveLength(0); expect(actions()).toHaveLength(0);
  });
});

describe("unfreeze", () => {
  it("returns a frozen (paused) group to active and records it", async () => {
    seed("active"); await freezeGroup(p);
    const r = await unfreezeGroup({ ...p, reason: "cleared" });
    expect(r).toEqual({ ok: true, groupName: "Ajo" });
    expect(group().status).toBe("active"); expect(adminState()[0].status).toBe("active");
    expect(actions().map(a => a.action_type)).toEqual(["freeze_group", "unfreeze_group"]);
  });

  it.each(["forming", "active", "completed", "dissolved"])("can NEVER activate a %s group (the old route set any group to active)", async (status) => {
    seed(status, "frozen");                                    // even a stale 'frozen' record cannot revive or activate it
    const r = await unfreezeGroup(p);
    expect(r).toMatchObject({ ok: false, httpStatus: 409 });
    expect(group().status).toBe(status); expect(actions()).toHaveLength(0);
  });

  it("a group that is paused for another reason (not frozen by an admin) is left alone", async () => {
    seed("paused"); expect(await unfreezeGroup(p)).toMatchObject({ ok: false, httpStatus: 409 });
    seed("paused", "active"); expect(await unfreezeGroup(p)).toMatchObject({ ok: false, httpStatus: 409 });
    expect(group().status).toBe("paused");
  });

  it("if the audit row cannot be written, the group goes back to paused and stays recorded as frozen", async () => {
    seed("active"); await freezeGroup(p);
    const restore = failing("group_admin_actions", "insert");
    try { expect(await unfreezeGroup(p)).toMatchObject({ ok: false, httpStatus: 500 }); } finally { restore(); }
    expect(group().status).toBe("paused"); expect(adminState()[0].status).toBe("frozen");
  });

  it("a dissolved-after-frozen group (paused, then dissolved) cannot be brought back through unfreeze", async () => {
    seed("active"); await freezeGroup(p);
    group().status = "dissolved";
    expect(await unfreezeGroup(p)).toMatchObject({ ok: false, httpStatus: 409 });
    expect(group().status).toBe("dissolved");
  });
});

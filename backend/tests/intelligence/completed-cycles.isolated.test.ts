import { describe, it, expect, vi, beforeEach } from "vitest";

// Stage 3 completion / Area A: lifetime completed-cycle counts. ISOLATED: pure functions + fake database (verification level 2).
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { assessRotationRecord, countGroupCycles, countUserCycles, loadGroupCycleCounts, loadUserCycleCounts, type RotationRecordRow, type RotationMemberRow } from "../../src/lib/completedCycles";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
beforeEach(() => resetAll());

const vTurns = (users: string[]) => users.map((u, i) => ({ cycleNumber: i + 1, recipientUserId: u, transactionId: `tx-${u}-${i}` }));
const rot = (id: string, o: Partial<RotationRecordRow> & { verified?: string[]; attested?: string[] } = {}): RotationRecordRow => {
  const verified = o.verified ?? ["a", "b", "c"]; const attested = o.attested ?? [];
  const att = attested.map((u, i) => ({ cycleNumber: verified.length + i + 1, recipientUserId: u }));
  return { id, group_id: o.group_id ?? "g1", rotation_number: o.rotation_number ?? 1, planned_cycles: o.planned_cycles ?? verified.length + attested.length, status: o.status ?? "completed",
    kind: o.kind ?? "initial", completed_at: o.completed_at === undefined ? "2026-10-01T00:00:00Z" : o.completed_at,
    evidence: o.evidence === undefined ? { startCycle: 1, verifiedTurns: vTurns(verified), attestedTurns: att } : o.evidence };
};
const mem = (rotation_id: string, user_id: string, o: Partial<RotationMemberRow> = {}): RotationMemberRow => ({ rotation_id, group_id: "g1", user_id, outcome: "completed", credit_eligible: true, turn_cycle: 1, turn_verified: true, ...o });

describe("a group's lifetime completed cycles", () => {
  it("counts verified completions and keeps attested ones in a separate number", () => {
    const c = countGroupCycles([rot("r1"), rot("r2", { rotation_number: 2 }), rot("r3", { rotation_number: 3, kind: "migrated_initial", verified: ["a"], attested: ["b", "c"] })]);
    expect(c).toMatchObject({ verified: 2, attested: 1, rejected: 0, attestedPartiallyVerifiedTurns: 1 });
    expect(c.sources.verified).toEqual(["r1", "r2"]); expect(c.sources.attested).toEqual(["r3"]);
  });
  it("does not count a rotation still forming or active (neither verified nor rejected)", () => {
    expect(countGroupCycles([rot("r1", { status: "active", completed_at: null })])).toMatchObject({ verified: 0, attested: 0, rejected: 0 });
  });
  it("does not count incomplete or unproven records, and says why", () => {
    const c = countGroupCycles([
      rot("noev", { evidence: null }), rot("short", { planned_cycles: 5 }), rot("notime", { completed_at: null }),
      rot("dupturn", { evidence: { verifiedTurns: [{ cycleNumber: 1, recipientUserId: "a", transactionId: "t1" }, { cycleNumber: 1, recipientUserId: "b", transactionId: "t2" }] }, planned_cycles: 2 }),
      rot("duprecipient", { evidence: { verifiedTurns: [{ cycleNumber: 1, recipientUserId: "a", transactionId: "t1" }, { cycleNumber: 2, recipientUserId: "a", transactionId: "t2" }] }, planned_cycles: 2 }),
      rot("sametx", { evidence: { verifiedTurns: [{ cycleNumber: 1, recipientUserId: "a", transactionId: "t1" }, { cycleNumber: 2, recipientUserId: "b", transactionId: "t1" }] }, planned_cycles: 2 }),
      rot("notx", { evidence: { verifiedTurns: [{ cycleNumber: 1, recipientUserId: "a" }] }, planned_cycles: 1 }),
    ].map((r, i) => ({ ...r, rotation_number: i + 1 })));
    expect(c).toMatchObject({ verified: 0, attested: 0, rejected: 7 });
    expect(c.sources.rejected.map(r => r.rotationId).sort()).toEqual(["duprecipient", "dupturn", "noev", "notime", "notx", "sametx", "short"]);
    expect(c.sources.rejected.every(r => r.reasons.length > 0)).toBe(true);
  });
  it("collapses a duplicated rotation row so it counts once", () => {
    const c = countGroupCycles([rot("r1"), rot("r1-dup", { completed_at: "2026-10-02T00:00:00Z" })]);
    expect(c.verified).toBe(1); expect(c.notes.join(" ")).toMatch(/duplicate/); expect(c.sources.verified).toEqual(["r1"]);
  });
  it("keeps counting a dissolved group's history (the group's own status is never consulted)", () => {
    db.groups = [{ id: "g1", status: "dissolved", is_active: false }] as any;
    expect(countGroupCycles([rot("r1")]).verified).toBe(1);
  });
  it("is reproducible from the stored evidence: every counted id is in sources and re-assessing each gives the same class", () => {
    const rows = [rot("r1"), rot("r2", { rotation_number: 2, verified: ["a"], attested: ["b", "c"], kind: "migrated_initial" })];
    const c = countGroupCycles(rows);
    for (const id of c.sources.verified) expect(assessRotationRecord(rows.find(r => r.id === id)!).cls).toBe("verified");
    for (const id of c.sources.attested) expect(assessRotationRecord(rows.find(r => r.id === id)!).cls).toBe("attested");
  });
});

describe("a user's lifetime completed cycles across every membership", () => {
  it("adds up completions in different groups, verified and attested apart", () => {
    const rots = [rot("r1"), rot("r2", { group_id: "g2" }), rot("r3", { group_id: "g3", kind: "migrated_initial", verified: ["a"], attested: ["b", "c"] })];
    const rows = [mem("r1", "a"), mem("r2", "a"), mem("r3", "b", { turn_verified: false, credit_eligible: false })];
    expect(countUserCycles("a", rots, rows)).toMatchObject({ verified: 2, attested: 0 });
    expect(countUserCycles("b", rots, rows)).toMatchObject({ verified: 0, attested: 1 });
  });
  it("counts several completions in the same group (renewals) once each, not once per row", () => {
    const rots = [rot("r1"), rot("r2", { rotation_number: 2 })];
    const rows = [mem("r1", "a"), mem("r1", "a"), mem("r2", "a")];
    expect(countUserCycles("a", rots, rows).verified).toBe(2);
  });
  it("does not count a rotation the user left, was removed from, or defaulted in — but a completion earlier in the same group still counts", () => {
    const rots = [rot("r1"), rot("r2", { rotation_number: 2 }), rot("r3", { rotation_number: 3 }), rot("r4", { rotation_number: 4 })];
    const rows = [mem("r1", "a"), mem("r2", "a", { outcome: "left" }), mem("r3", "a", { outcome: "removed" }), mem("r4", "a", { outcome: "defaulted" })];
    expect(countUserCycles("a", rots, rows)).toMatchObject({ verified: 1, attested: 0 });
  });
  it("does not count a member who has no turn in the rotation's evidence, or a rotation that is not proven", () => {
    const rots = [rot("r1"), rot("r2", { rotation_number: 2, evidence: null })];
    const c = countUserCycles("z", rots, [mem("r1", "z"), mem("r2", "z")]);
    expect(c).toMatchObject({ verified: 0, attested: 0, rejected: 2 });
  });
  it("a verified rotation whose member row says the turn was not verified is not counted as verified", () => {
    const c = countUserCycles("a", [rot("r1")], [mem("r1", "a", { turn_verified: false })]);
    expect(c).toMatchObject({ verified: 0, attested: 1 });
  });
  it("ignores other users' rows", () => {
    expect(countUserCycles("a", [rot("r1")], [mem("r1", "b")])).toMatchObject({ verified: 0, attested: 0, rejected: 0 });
  });
  it("a user with no history has a real zero with no notes of doubt", () => {
    expect(countUserCycles("nobody", [], [])).toMatchObject({ verified: 0, attested: 0, rejected: 0 });
  });
});

describe("loaders (fake database)", () => {
  it("read across pages and agree with the pure counts; an unreadable history throws rather than returning zero", async () => {
    T("group_rotations").push(rot("r1"), rot("r2", { group_id: "g2" }));
    T("group_rotation_members").push(mem("r1", "a"), mem("r2", "a", { group_id: "g2" }));
    expect(await loadUserCycleCounts("a")).toMatchObject({ verified: 2 });
    expect(await loadGroupCycleCounts("g1")).toMatchObject({ verified: 1 });
    expect(await loadGroupCycleCounts("empty")).toMatchObject({ verified: 0, attested: 0 });
    const { supabase } = await import("../../src/lib/supabase");
    const orig = (supabase as any).from; (supabase as any).from = () => { throw new Error("db down"); };
    try { await expect(loadGroupCycleCounts("g1")).rejects.toThrow(); } finally { (supabase as any).from = orig; }
  });
});

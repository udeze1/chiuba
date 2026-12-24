import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 2 remediation 1: the automatic removal of a defaulting leader PROCEEDS when its decision snapshot cannot be recorded, and the gap is made durable and
// detectable. ISOLATED: the REAL removeDefaultingMember + decideSuccessor + decideSnapshotGaps writer, the rule engine and collaborators mocked, the database in memory.
// Nothing about WHO succeeds changes: the fallback is the switch-off rule path (rankPayoutOrder, then enforceRules for each candidate).

const state = vi.hoisted(() => ({ ranked: [] as any[], blocked: new Set<string>(), rpcArgs: [] as any[], enforceCalls: [] as any[], enforceThrows: false, bookkeeping: [] as any[], auditAtRpc: [] as number[] }));

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/signals", () => ({ emitSignal: async () => undefined, RULES: new Proxy({}, { get: () => "x" }) }));
vi.mock("../../src/lib/predictions", () => ({ resolveLatestPredictionForEntity: async () => undefined }));
vi.mock("../../src/lib/groupHealth", () => ({ triggerGroupHealth: async () => undefined }));
vi.mock("../../src/lib/groupBehavior", () => ({ triggerGroupBehavior: async () => undefined }));
vi.mock("../../src/lib/groupRotation", () => ({ getRotationInfo: async () => ({ rotationNumber: 1, startCycle: 1 }) }));
vi.mock("../../src/lib/bookkeeping", () => ({ reportBookkeepingFailure: (f: any) => { state.bookkeeping.push(f); } }));
vi.mock("../../src/lib/rules", () => ({
  rankPayoutOrder: async () => state.ranked,
  enforceRules: async (userId: string, action: string) => {
    state.enforceCalls.push({ userId, action });
    if (state.enforceThrows) throw new Error("rule engine unavailable");
    return { allowed: !state.blocked.has(userId), reason: "limit", ruleId: null };
  },
}));

import { removeDefaultingMember as remove } from "../../src/lib/groupMembership";
import { decideSuccessor, DecisionSnapshotError } from "../../src/lib/decisionSnapshots";
import { REMOVAL_GAP_ACTION, leaderRemovalGapKey, resolveSnapshotGap } from "../../src/lib/decisionSnapshotGaps";
import { runDecisionSnapshotGapCheck } from "../../src/lib/decisionSnapshotMonitor";
import { db, resetAll, rpcHandlers, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const G = "g1";
const gapRows = () => T("audit_logs").filter(r => r.action === REMOVAL_GAP_ACTION);

function seed(opts: { rankingInputsFail?: boolean } = {}) {
  resetAll();
  for (const t of ["groups", "group_members", "audit_logs"]) (db as any)[t] = [];
  state.rpcArgs = []; state.enforceCalls = []; state.blocked = new Set(); state.enforceThrows = false; state.bookkeeping = []; state.auditAtRpc = [];
  T("groups").push({ id: G, name: "Ajo", current_member_count: 4, total_defaults: 0 });
  T("group_members").push({ id: "mL", group_id: G, user_id: "uL", role: "leader", status: "active" });
  for (const i of [1, 2, 3]) T("group_members").push({ id: `m${i}`, group_id: G, user_id: `u${i}`, role: "member", status: "active" });
  state.ranked = [{ memberId: "m1", userId: "u1", position: 1 }, { memberId: "m2", userId: "u2", position: 2 }, { memberId: "m3", userId: "u3", position: 3 }, { memberId: "mL", userId: "uL", position: 4 }];
  for (const k of Object.keys(rpcHandlers)) delete rpcHandlers[k];
  rpcHandlers.remove_leader_with_succession_atomic = (a: any) => {
    state.rpcArgs.push(a); state.auditAtRpc.push(gapRows().length);
    const m = T("group_members").find(x => x.id === a.p_removed_member_id);
    if (m.status !== "active") return { data: "already_removed", error: null };
    m.status = "removed"; return { data: "ok", error: null };
  };
  // Recording fails: the ranking inputs cannot be read (a DecisionSnapshotError), exactly like a failed snapshot write.
  rpcHandlers.decision_payout_ranking_inputs = () => ({ data: null, error: { message: opts.rankingInputsFail === false ? "x" : "snapshot store down", code: "XX000" } });
}
beforeEach(() => { vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { delete process.env.ENABLE_DECISION_SNAPSHOTS; vi.restoreAllMocks(); });

describe("defaulting leader removal when the snapshot cannot be recorded (switch on)", () => {
  it("the removal PROCEEDS with exactly the successor the unrecorded rule picks, and the RPC receives the original arguments", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(state.rpcArgs).toEqual([{ p_group_id: G, p_removed_member_id: "mL", p_successor_member_id: "m1", p_removal_reason: "defaults" }]);
    expect(T("group_members").find(m => m.id === "mL").status).toBe("removed");
  });

  it("the succession RULE is unchanged: a blocked top candidate is skipped; nobody eligible leaves the group leaderless (nothing invented)", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true"; state.blocked.add("u1");
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(state.rpcArgs[0].p_successor_member_id).toBe("m2");
    expect(state.enforceCalls.every(c => c.action === "group_lead_transfer")).toBe(true);
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true"; for (const u of ["u1", "u2", "u3"]) state.blocked.add(u);
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(state.rpcArgs[0].p_successor_member_id).toBeNull(); expect(state.rpcArgs).toHaveLength(1);
  });

  it("the gap is recorded DURABLY and BEFORE the removal, with what a reviewer needs to reconcile deliberately", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(state.auditAtRpc).toEqual([1]);                                  // the record already existed when the removal ran
    const row = gapRows()[0];
    expect(row).toMatchObject({ action: REMOVAL_GAP_ACTION, user_id: "uL", entity_type: "group_member", entity_id: "mL" });
    expect(row.metadata).toMatchObject({ gap_key: leaderRemovalGapKey("mL"), decision_type: "leader_succession_ranking", request_key: "removal-mL", group_id: G, member_id: "mL", removal_reason: "defaults" });
    expect(row.metadata.snapshot_error).toMatch(/snapshot store down/);
    expect(row.metadata.chosen_successor).toMatchObject({ memberId: "m1" });
    expect(row.metadata.ranked_order.map((r: any) => r.memberId)).toEqual(["m1", "m2", "m3", "mL"]);
    expect(row.metadata.note).toMatch(/without its decision snapshot/);
  });

  it("the gap detector reports it, and keeps reporting it until an explicit resolution; the original gap row is never changed", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    rpcHandlers.report_decision_snapshot_gaps = () => ({ data: [], error: null });
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    const before = JSON.stringify(gapRows());
    const r1 = await runDecisionSnapshotGapCheck(); expect(r1.success).toBe(false); expect(r1.errors[0]).toMatch(/^SNAPSHOT_GAPS .*leader_removals_without_snapshot=1/);
    expect((await runDecisionSnapshotGapCheck()).success).toBe(false);          // time does not clear it
    expect((await resolveSnapshotGap({ gapKey: leaderRemovalGapKey("mL"), actorId: "admin-1", note: "reviewed; successor m1 is correct under the rule" })).ok).toBe(true);
    expect((await runDecisionSnapshotGapCheck())).toEqual({ success: true, errors: [] });
    expect(JSON.stringify(gapRows())).toBe(before);                              // history preserved
    expect(T("audit_logs").filter(r => r.action === "decision_snapshot_gap_resolved")).toHaveLength(1);
  });

  it("a resolution needs a gap key and a written note (no silent clearing)", async () => {
    seed();
    expect((await resolveSnapshotGap({ gapKey: "", actorId: "a", note: "x" })).ok).toBe(false);
    expect((await resolveSnapshotGap({ gapKey: "k", actorId: "a", note: "  " })).ok).toBe(false);
    expect(T("audit_logs")).toHaveLength(0);
  });

  it("if the gap record itself cannot be written, the removal STILL proceeds and the failure is escalated (never silent)", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    const real = fakeSupabase.from; (fakeSupabase as any).from = (t: string) => t === "audit_logs" ? ({ insert: async () => ({ error: { message: "audit store down" } }) }) : real(t);
    try { await remove({ groupId: G, memberId: "mL", reason: "defaults" }); } finally { (fakeSupabase as any).from = real; }
    expect(state.rpcArgs).toHaveLength(1);
    expect(state.bookkeeping).toHaveLength(1); expect(state.bookkeeping[0]).toMatchObject({ operation: "decision_snapshot.leader_removal_gap", next: "needs_reconciliation", entityId: "mL" });
    expect(state.bookkeeping[0].detail).toMatch(/audit store down/);
  });

  it("DUPLICATE execution: a replay after the removal is a no-op (no second removal, no second gap); parallel callers produce one reported gap", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    rpcHandlers.report_decision_snapshot_gaps = () => ({ data: [], error: null });
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });         // replay: member no longer active
    expect(state.rpcArgs).toHaveLength(1); expect(gapRows()).toHaveLength(1);
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true"; rpcHandlers.report_decision_snapshot_gaps = () => ({ data: [], error: null });
    await Promise.all([remove({ groupId: G, memberId: "mL", reason: "defaults" }), remove({ groupId: G, memberId: "mL", reason: "defaults" })]);
    expect(state.rpcArgs.filter(a => a.p_removed_member_id === "mL").length).toBeGreaterThanOrEqual(1);
    expect(T("group_members").find(m => m.id === "mL").status).toBe("removed");   // removed exactly once by the database's own guard
    expect((await runDecisionSnapshotGapCheck()).errors[0]).toMatch(/leader_removals_without_snapshot=1\b/);   // two rows at most, ONE gap
  });

  it("PARTIAL failure: if the removal RPC then fails, the gap record stays (conservative), the member is still active, and nothing claims a retry", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    rpcHandlers.remove_leader_with_succession_atomic = () => ({ data: null, error: { message: "db down" } });
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(T("group_members").find(m => m.id === "mL").status).toBe("active");
    expect(gapRows()).toHaveLength(1);
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "groupMembership.ts"), "utf8");
    expect(src).not.toMatch(/retried by its caller on the next run/); expect(src).toMatch(/Nothing retries the removal itself/);
  });
});

describe("what does NOT change", () => {
  it("snapshot recording works: no gap row, and the recorded path is used", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    rpcHandlers.decision_payout_ranking_inputs = () => ({ data: { read_at: "2026-11-01T00:00:00Z", group_id: G, migration_checkpoint_id: null, members: [] }, error: null });
    rpcHandlers.record_decision_snapshot = () => ({ data: [{ snapshot_id: "s1", replayed: false }], error: null });
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(gapRows()).toHaveLength(0);
  });

  it("switch OFF: the old path exactly, no gap row, no snapshot calls", async () => {
    seed(); let called = 0; rpcHandlers.decision_payout_ranking_inputs = () => { called++; return { data: null, error: { message: "x" } }; };
    await remove({ groupId: G, memberId: "mL", reason: "defaults" });
    expect(called).toBe(0); expect(gapRows()).toHaveLength(0); expect(state.rpcArgs[0].p_successor_member_id).toBe("m1");
  });

  it("a NON-snapshot failure (the rule engine itself) still throws before anything is changed, with no gap row", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true"; state.enforceThrows = true;
    await expect(remove({ groupId: G, memberId: "mL", reason: "defaults" })).rejects.toThrow(/rule engine unavailable/);
    expect(state.rpcArgs).toHaveLength(0); expect(gapRows()).toHaveLength(0);
  });

  it("the VOLUNTARY path is unchanged: without the option a snapshot failure still fails closed", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    await expect(decideSuccessor({ groupId: G, leavingMemberId: "mL", process: "t", requestKey: "leave-1" })).rejects.toBeInstanceOf(DecisionSnapshotError);
    expect(gapRows()).toHaveLength(0);
  });

  it("removing an ordinary member never touches any of this", async () => {
    seed(); process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    await remove({ groupId: G, memberId: "m2", reason: "defaults" });
    expect(state.enforceCalls).toHaveLength(0); expect(state.rpcArgs).toHaveLength(0); expect(gapRows()).toHaveLength(0);
  });

  it("static: the fallback is confined to removeDefaultingMember (the only caller passing proceedOnSnapshotFailure)", () => {
    const root = path.join(__dirname, "..", "..", "src");
    const hits: string[] = [];
    const walk = (d: string) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, f.name); if (f.isDirectory()) walk(p); else if (p.endsWith(".ts") && /proceedOnSnapshotFailure\s*:\s*true/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p).replace(/\\/g, "/")); } };
    walk(root);
    expect(hits).toEqual(["lib/groupMembership.ts"]);
  });
});

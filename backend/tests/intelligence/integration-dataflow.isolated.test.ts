import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 3 integration pass: evidence travels from the source records to the intended consumer, and ONLY there. ISOLATED (verification level 2): the real pipeline code runs
// against the fake database; none of this is local-engine, Chiuba-dev or production verification.
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({ emitEvent: async () => ({ id: "e" }) }));
vi.mock("../../src/lib/trust", () => ({ triggerTrust: async () => undefined }));
import { runGroupBehaviorPipeline } from "../../src/lib/groupBehavior";
import { buildUserIntelligenceView, buildGroupIntelligenceView } from "../../src/lib/intelligenceEvidenceView";
import { db, resetAll } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const ago = (d: number) => new Date(Date.now() - d * 86400000).toISOString();
let seq = 0;
const ev = (o: any) => T("group_obligation_events").push({ seq: ++seq, group_id: "g1", cycle_number: 1, member_id: "m1", user_id: "u1", provenance: "live", from_status: null, to_status: null, due_at: ago(70), grace_ends_at: ago(67), payment_at_ledger: null, recovers_seq: null, detail: {}, occurred_at: ago(1), ...o });
// one obligation's events: due `dueAgo` days ago, outcome as given
const obligation = (id: string, cycle: number, dueAgo: number, kind: "on_time" | "missed" | "recovered") => {
  const base = { obligation_id: id, cycle_number: cycle, due_at: ago(dueAgo), grace_ends_at: ago(dueAgo - 3) };
  ev({ ...base, event_type: "opened", to_status: "pending", occurred_at: ago(dueAgo + 1) });
  if (kind === "on_time") ev({ ...base, event_type: "paid", from_status: "pending", to_status: "paid_on_time", payment_at_ledger: ago(dueAgo), occurred_at: ago(dueAgo) });
  else { const mseq = seq + 1; ev({ ...base, event_type: "missed", from_status: "pending", to_status: "missed", occurred_at: ago(dueAgo - 4) });
    if (kind === "recovered") ev({ ...base, event_type: "recovered", from_status: "missed", to_status: "recovered", payment_at_ledger: ago(dueAgo - 6), recovers_seq: mseq, occurred_at: ago(dueAgo - 6) }); }
};
beforeEach(() => {
  seq = 0; resetAll();
  for (const t of ["groups", "group_members", "group_behavior_metrics", "trust_engine", "group_emergency_fund_debts", "group_rotation_members", "group_rotations", "group_obligation_events", "group_obligation_exemptions", "group_cycle_contributions", "group_cycles", "group_health_snapshots", "events"]) (db as any)[t] = [];
});
const seed = (opts: { backedPayout?: boolean } = {}) => {
  T("accounts").push({ id: "a", owner_id: "u1", owner_type: "user", account_status: "active" });
  T("groups").push({ id: "g1", created_by: "u1", max_members: 6, total_cycles_planned: 6, current_member_count: 6, payout_order_type: "automatic", contribution_frequency: "weekly", status: "active", current_cycle: 5, migration_checkpoint_id: null });
  T("group_members").push({ id: "m1", group_id: "g1", user_id: "u1", role: "leader", status: "active", total_contributions_made: 3, total_contributions_missed: 1, consecutive_on_time: 1, payout_position: 3, payout_collected: true, payout_collected_at: ago(20), joined_at: ago(90), left_at: null, removed_at: null });
  T("transactions").push({ id: "tx1", transaction_type: "payout", status: "success", created_at: ago(20), metadata: { group_id: "g1", recipient_user_id: "u1", pool_account_id: "pool" } });
  if (opts.backedPayout !== false) T("ledger_entries").push({ transaction_id: "tx1", account_id: "pool", entry_type: "debit", amount: 600, created_at: ago(20) }, { transaction_id: "tx1", account_id: "w", entry_type: "credit", amount: 600, created_at: ago(20) });
  // two obligations due before the payout (one missed), four after (on time, late-recovered, missed, on time)
  obligation("o1", 1, 40, "on_time"); obligation("o2", 2, 30, "missed");
  obligation("o3", 3, 15, "on_time"); obligation("o4", 4, 12, "recovered"); obligation("o5", 5, 8, "missed"); obligation("o6", 6, 3, "on_time");
};
const lifetime = () => T("group_behavior_metrics").find(r => r.window_type === "lifetime");

describe("post-payout performance: source events -> Group Behaviour evidence (the acceptance path)", () => {
  it("ledger-backed payout time + obligation due dates produce the stored post-payout evidence, with version and period", async () => {
    seed(); await runGroupBehaviorPipeline();
    const p = lifetime().inputs_snapshot.post_payout_performance;
    expect(p).toMatchObject({ version: "post-payout-v1", payouts_observed: 1, payouts_unverified: 0 });
    expect(p.post).toMatchObject({ due: 4, on_time_or_early: 2, recovered: 1, missed: 1, outstanding: 1 });
    expect(p.pre.due).toBe(2);
    expect(p.per_payout[0]).toMatchObject({ group_id: "g1", transaction_id: "tx1", completed_remaining: false, post_due: 4, post_outstanding: 1 });
    expect(typeof p.per_payout[0].payout_at).toBe("string");                     // observation period start is preserved
  });
  it("the pre-payout miss stays pre-payout: it is not counted in the post-payout bucket", async () => {
    seed(); await runGroupBehaviorPipeline();
    expect(lifetime().inputs_snapshot.post_payout_performance.post.missed).toBe(1);   // only o5, not o2
  });
  it("a payout the ledger does not back cannot influence the split: nothing is observed and it is reported as unverified", async () => {
    seed({ backedPayout: false }); await runGroupBehaviorPipeline();
    expect(lifetime().inputs_snapshot.post_payout_performance).toMatchObject({ payouts_observed: 0, payouts_unverified: 1, post: { due: 0 } });
  });
  it("a member with no payout has zero payouts observed - not a failed or perfect record", async () => {
    seed(); T("transactions").length = 0; T("ledger_entries").length = 0; await runGroupBehaviorPipeline();
    const p = lifetime().inputs_snapshot.post_payout_performance;
    expect(p).toMatchObject({ payouts_observed: 0, post: { due: 0 } }); expect(p.per_payout).toEqual([]);
  });
  it("re-running the pipeline is idempotent: one row, identical evidence, no double counting", async () => {
    seed(); await runGroupBehaviorPipeline(); const first = JSON.stringify(lifetime().inputs_snapshot.post_payout_performance);
    await runGroupBehaviorPipeline();
    expect(T("group_behavior_metrics").filter(r => r.window_type === "lifetime")).toHaveLength(1);
    expect(JSON.stringify(lifetime().inputs_snapshot.post_payout_performance)).toBe(first);
  });
  it("if the evidence cannot be read the row still computes and says the evidence is unavailable (not zero)", async () => {
    seed(); const { supabase } = await import("../../src/lib/supabase"); const orig = (supabase as any).from;
    (supabase as any).from = (t: string) => { if (t === "ledger_entries") throw new Error("ledger down"); return orig(t); };
    try { await runGroupBehaviorPipeline(); } finally { (supabase as any).from = orig; }
    expect(lifetime()).toBeTruthy(); expect(lifetime().inputs_snapshot.post_payout_performance).toMatchObject({ unavailable: true });
  });
  it("the legacy score and flag are produced exactly as before: the evidence does not enter group_behavior_score", async () => {
    seed(); await runGroupBehaviorPipeline(); const withEvidence = lifetime().group_behavior_score;
    T("group_behavior_metrics").length = 0; T("transactions").length = 0; T("ledger_entries").length = 0; await runGroupBehaviorPipeline();
    expect(lifetime().group_behavior_score).toBe(withEvidence);
  });
});

describe("exposure: the intended consumer can read the stored and live results", () => {
  it("the admin user view returns the stored Group Behaviour evidence, the live recomputation and the completed-cycle counts", async () => {
    seed(); await runGroupBehaviorPipeline();
    T("group_rotations").push({ id: "r1", group_id: "g1", rotation_number: 1, planned_cycles: 1, status: "completed", kind: "initial", completed_at: ago(1), evidence: { verifiedTurns: [{ cycleNumber: 1, recipientUserId: "u1", transactionId: "tx1" }], attestedTurns: [] } });
    T("group_rotation_members").push({ rotation_id: "r1", group_id: "g1", user_id: "u1", outcome: "completed", credit_eligible: true, turn_cycle: 1, turn_verified: true });
    const v: any = await buildUserIntelligenceView("u1");
    expect(v.completedCycles).toMatchObject({ available: true, data: { verified: 1, attested: 0 } });
    expect(v.postPayout.stored).toMatchObject({ available: true, data: { postPayoutPerformance: { version: "post-payout-v1" } } });
    expect(v.postPayout.live).toMatchObject({ available: true, data: { payouts: [expect.objectContaining({ groupId: "g1", split: "known" })] } });
  });
  it("the stored nightly capital retention metrics (previously read by nothing) are returned, one row per window; no rows is an empty list, an unreadable table is unavailable", async () => {
    seed(); T("capital_retention_metrics").push({ user_id: "u1", window_type: "lifetime", median_dwell_time_seconds: 3600, pct_retained_7d: 0.4 }, { user_id: "u2", window_type: "lifetime" });
    const v: any = await buildUserIntelligenceView("u1");
    expect(v.capitalRetention).toMatchObject({ available: true, data: [expect.objectContaining({ window_type: "lifetime", median_dwell_time_seconds: 3600 })] }); expect(v.capitalRetention.data).toHaveLength(1);
    const { supabase } = await import("../../src/lib/supabase"); const orig = (supabase as any).from;
    (supabase as any).from = (t: string) => { if (t === "capital_retention_metrics") throw new Error("down"); return orig(t); };
    try { expect(((await buildUserIntelligenceView("u1")) as any).capitalRetention).toEqual({ available: false, reason: "down" }); } finally { (supabase as any).from = orig; }
  });
  it("a block that cannot be read is 'unavailable' with a reason - never an empty or zero value", async () => {
    seed(); const { supabase } = await import("../../src/lib/supabase"); const orig = (supabase as any).from;
    (supabase as any).from = (t: string) => { if (t === "group_rotation_members") throw new Error("down"); return orig(t); };
    try { const v: any = await buildUserIntelligenceView("u1"); expect(v.completedCycles).toEqual({ available: false, reason: "down" }); expect(v.exposure).toBeDefined(); } finally { (supabase as any).from = orig; }
  });
  it("the admin group view carries the group's completed cycles and the descriptive evidence (positions, reassigned payouts, leadership, default shares)", async () => {
    seed(); T("events").push({ event_type: "payout_requested", aggregate_id: "g1", transaction_id: "tx1", destination_id: "u1", payload: { recipientReassignedReason: "paid_early_access", originalScheduledUserId: "u9" } });
    const v: any = await buildGroupIntelligenceView("g1");
    expect(v.completedCycles).toMatchObject({ available: true });
    expect(v.descriptive).toMatchObject({ available: true, data: { earlyAndReassignedPayouts: { reassigned: 1, byReason: { paidEarlyAccess: 1 }, displaced: ["u9"] }, leadership: { creatorIsCurrentLeader: true }, payoutPositions: { early: 0, middle: 1 } } });
  });
  it("the routes exist behind the admin router and use only the read-only view builder", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "routes", "adminOps.ts"), "utf8");
    expect(src).toContain('router.get("/people/:userId/intelligence"'); expect(src).toContain('router.get("/groups/:groupId/intelligence"');
    const block = src.slice(src.indexOf('router.get("/people/:userId/intelligence"'), src.indexOf("// ── Business intelligence"));
    expect(block).not.toMatch(/\.(insert|update|upsert|delete)\(|router\.(post|put|patch|delete)/);
    const view = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "intelligenceEvidenceView.ts"), "utf8");
    expect(view).not.toMatch(/\.(insert|update|upsert|delete)\(|\.rpc\(/);
  });
  it("the view returns no identity numbers, hashes or provider references", async () => {
    seed(); T("profiles").push({ user_id: "u1", full_name: "A", bvn_hash: "SECRETHASH", nin_hash: "SECRETNIN" }); T("kyc_profiles").push({ user_id: "u1", kyc_tier: 1, kyc_status: "approved", bvn_hash: "SECRETHASH" });
    const s = JSON.stringify(await buildUserIntelligenceView("u1")); expect(s).not.toMatch(/SECRETHASH|SECRETNIN|bvn_hash|nin_hash/);
  });
});

describe("intended non-consumption stays true", () => {
  const src = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
  it("Trust, rules, payout ranking and the payout engine do not read the post-payout evidence, completed-cycle counts or the view", () => {
    for (const f of ["lib/trust.ts", "lib/rules.ts", "lib/payoutRanking.ts", "lib/payoutEngine.ts", "lib/groupHealth.ts", "lib/groupMembership.ts"]) {
      expect(/post_payout_performance|postPayoutPerformance|completedCycles|intelligenceEvidenceView/.test(src(f)), f).toBe(false);
    }
  });
  it("the view is imported only by the admin operations route", () => {
    const root = path.join(__dirname, "..", "..", "src"); const hits: string[] = [];
    const walk = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (p.endsWith(".ts") && /["']\.\.?\/(lib\/)?intelligenceEvidenceView["']/.test(fs.readFileSync(p, "utf8"))) hits.push(path.relative(root, p).replace(/\\/g, "/")); } };
    walk(root); expect(hits).toEqual(["routes/adminOps.ts"]);
  });
});

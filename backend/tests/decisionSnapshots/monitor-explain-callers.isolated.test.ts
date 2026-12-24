import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 2 completion: (1) the Trust gap monitor jobs, (2) restricted + audit-logged explanation access, (3) the wiring of the remaining eligibility callers.
// ISOLATED over the in-memory database; the database-side functions are proved on a real PostgreSQL engine in the other decisionSnapshots test files.

vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
import { runDecisionSnapshotGapCheck, verifyGapCheckCoverage, proveGapCheckExecuted, SNAPSHOT_GAP_CHECK_JOB } from "../../src/lib/decisionSnapshotMonitor";
import { viewDecisionExplanation } from "../../src/lib/decisionExplanations";
import { ESSENTIAL_JOBS } from "../../src/lib/jobAlerting";
import { db, resetAll, rpcHandlers, fakeSupabase } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const SRC = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
beforeEach(() => { resetAll(); for (const k of Object.keys(rpcHandlers)) delete rpcHandlers[k]; vi.spyOn(console, "error").mockImplementation(() => undefined); });
afterEach(() => { delete process.env.ENABLE_DECISION_SNAPSHOTS; delete process.env.ENABLE_DECISION_EXPLANATIONS; });

describe("Trust snapshot gap check job", () => {
  it("is INERT while the switch is off: reports SKIPPED (not clean), calls nothing (full state matrix: gap-monitor-remediation.isolated.test.ts)", async () => {
    let called = 0; rpcHandlers.report_decision_snapshot_gaps = () => { called++; return { data: [], error: null }; };
    const r = await runDecisionSnapshotGapCheck(); expect(r).toMatchObject({ success: true, skipped: true }); expect(r.errors[0]).toMatch(/^SKIPPED_FEATURE_DISABLED/); expect(called).toBe(0);
    expect(await verifyGapCheckCoverage()).toMatchObject({ ok: true, state: "disabled" });   // the watchdog is inert too, and says so
  });
  it("switch on: clean report succeeds; gaps FAIL the job with counts (so it pages); a check that cannot run is CHECKER_FAILED, never clean", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; const seen: any[] = [];
    rpcHandlers.report_decision_snapshot_gaps = (a: any) => { seen.push(a); return { data: [], error: null }; };
    expect(await runDecisionSnapshotGapCheck(new Date("2026-11-02T00:00:00Z"))).toEqual({ success: true, errors: [] });
    expect(seen[0].p_since).toBe("1970-01-01T00:00:00.000Z");                           // no look-back window (the old 72-hour window was a blind spot)
    rpcHandlers.report_decision_snapshot_gaps = () => ({ data: [{ gap_type: "trust_band_without_snapshot", subject_user_id: "u1" }, { gap_type: "trust_band_without_snapshot", subject_user_id: "u2" }], error: null });
    T("decision_snapshot_failures").push({ id: 1, decision_key: "trust_band_change:u9:30_day:t" });
    const gaps = await runDecisionSnapshotGapCheck(); expect(gaps.success).toBe(false); expect(gaps.errors[0]).toMatch(/^SNAPSHOT_GAPS .*capture_failures=1 trust_band_without_snapshot=2/);
    T("decision_snapshot_failures").length = 0;
    rpcHandlers.report_decision_snapshot_gaps = () => ({ data: null, error: { message: "function does not exist" } });
    const bad = await runDecisionSnapshotGapCheck(); expect(bad.success).toBe(false); expect(bad.errors[0]).toMatch(/^CHECKER_FAILED/); expect(bad.errors[0]).toMatch(/NOT been verified/);
    rpcHandlers.report_decision_snapshot_gaps = () => { throw new Error("boom"); };
    expect((await runDecisionSnapshotGapCheck()).errors[0]).toMatch(/^CHECKER_FAILED: boom/);
  });
  it("the watchdog proves the check EXECUTED (clean, or finished with gaps) and fails on a missing, started-but-unfinished, or CHECKER_FAILED history", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; const now = new Date("2026-11-02T12:00:00Z");
    const run = (status: string, errors: unknown[], at: string) => T("scheduler_runs").push({ job_name: SNAPSHOT_GAP_CHECK_JOB, status, errors, started_at: at });
    expect((await verifyGapCheckCoverage(now)).ok).toBe(false);                                         // never ran
    run("running", [], "2026-11-02T10:00:00Z"); expect((await verifyGapCheckCoverage(now)).reason).toMatch(/none completed/);
    run("failed", ["CHECKER_FAILED: x"], "2026-11-02T10:30:00Z"); expect((await verifyGapCheckCoverage(now)).ok).toBe(false);
    run("failed", ["SNAPSHOT_GAPS since=x capture_failures=1 trust_band_without_snapshot=0"], "2026-11-02T11:00:00Z"); expect((await verifyGapCheckCoverage(now)).ok).toBe(true);   // executed and reported
    resetAll(); run("completed", [], "2026-11-02T09:00:00Z"); expect((await verifyGapCheckCoverage(now)).ok).toBe(true);
    resetAll(); run("completed", [], "2026-11-01T01:00:00Z"); expect((await verifyGapCheckCoverage(now)).ok).toBe(false);                  // too old
    expect(proveGapCheckExecuted({ status: "failed", errors: [] })).toBe(false);
  });
  it("both jobs are registered with the scheduler and are essential (paged) jobs", () => {
    const sched = SRC("lib/scheduler.ts"); expect(sched).toMatch(/SNAPSHOT_GAP_CHECK_JOB,\s+schedule:\s+"35 \*\/3 \* \* \*"/); expect(sched).toMatch(/SNAPSHOT_GAP_WATCHDOG_JOB,\s+schedule:\s+"50 \*\/6 \* \* \*"/);
    expect(ESSENTIAL_JOBS.has("decision_snapshot_gap_check")).toBe(true); expect(ESSENTIAL_JOBS.has("decision_snapshot_gap_watchdog")).toBe(true);
  });
  it("is read-only: the module calls only the gap report and reads the run log", () => {
    const src = SRC("lib/decisionSnapshotMonitor.ts").split("\n").filter(l => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/rpc\("reconcile_trust_snapshot_gap"|\.insert\(|\.update\(|\.delete\(/); expect(src).toMatch(/report_decision_snapshot_gaps/);
  });
});

describe("restricted, audited decision explanations", () => {
  const SNAP = "11111111-1111-4111-8111-111111111111";
  const seed = () => {
    T("decision_snapshots").push({ id: SNAP, category: "ranking", decision_type: "payout_order_activation", subject_user_id: null, group_id: "g1", decided_at: "2026-11-01T10:00:00Z", outcome: "order_decided", outcome_detail: {}, inputs: {}, engine_version: "v", policy_versions: {}, thresholds: {}, reason_codes: ["X"], explanation: "because", missing_evidence: [], source_timestamps: {}, responsible_process: "t", recorded_at: "2026-11-01T10:00:00Z" });
    T("decision_snapshot_candidates").push({ snapshot_id: SNAP, subject_user_id: "u1", eligible: true, exclusion_reasons: [], inputs: {}, criteria: [{ name: "a", value: 1, direction: "desc" }], rank: 1 });
  };
  const SUPER = { name: "super", permissions: { all: true } }, PLAIN = { name: "ops", permissions: { freeze_user: true } }, GRANTED = { name: "reviewer", permissions: { view_decisions: true } };
  const view = (role: any) => viewDecisionExplanation({ actorId: "admin-1", role, snapshotId: SNAP });
  it("while ENABLE_DECISION_EXPLANATIONS is off: 404 for everyone (even super-admin), nothing read, nothing audited", async () => {
    seed(); const out = await view(SUPER); expect(out.status).toBe(404); expect(T("admin_actions")).toHaveLength(0);
  });
  it("switch on: a role without view_decisions gets 403 and no audit row; an unknown id 404; a malformed id 400", async () => {
    process.env.ENABLE_DECISION_EXPLANATIONS = "true"; seed();
    expect((await view(PLAIN)).status).toBe(403); expect((await view(null)).status).toBe(403);
    expect((await viewDecisionExplanation({ actorId: "a", role: SUPER, snapshotId: "22222222-2222-4222-8222-222222222222" })).status).toBe(404);
    expect((await viewDecisionExplanation({ actorId: "a", role: SUPER, snapshotId: "not-a-uuid" })).status).toBe(400);
    expect(T("admin_actions")).toHaveLength(0);
  });
  it("super-admin (and a role explicitly granted the key): 200 with the full record, and EXACTLY ONE audit row naming the actor and the decision", async () => {
    process.env.ENABLE_DECISION_EXPLANATIONS = "true"; seed();
    for (const role of [SUPER, GRANTED]) { const out = await view(role); expect(out.status).toBe(200); expect((out.body.decision as any).explanation).toBe("because"); expect((out.body.candidates as any[]).length).toBe(1); }
    const audit = T("admin_actions"); expect(audit).toHaveLength(2);
    expect(audit[0]).toMatchObject({ actor_id: "admin-1", action_type: "view_decision_explanation", target_entity_type: "decision_snapshot", target_entity_id: SNAP });
  });
  it("FAIL CLOSED: if the audit row cannot be written, NOTHING is returned", async () => {
    process.env.ENABLE_DECISION_EXPLANATIONS = "true"; seed();
    const real = fakeSupabase.from; (fakeSupabase as any).from = (t: string) => t === "admin_actions" ? ({ insert: async () => ({ error: { message: "audit store down" } }) }) : real(t);
    try { const out = await view(SUPER); expect(out.status).toBe(503); expect(JSON.stringify(out.body)).not.toMatch(/because|candidates|inputs/); } finally { (fakeSupabase as any).from = real; }
  });
  it("the admin route exists, is gated by the permission through the module, and nothing member-facing reads the snapshot tables", () => {
    expect(SRC("routes/admin.ts")).toMatch(/router\.get\("\/decisions\/:id"[\s\S]{0,300}viewDecisionExplanation/);
    for (const f of ["routes/groups.ts", "routes/wallet.ts", "routes/auth.ts", "routes/utilities.ts"]) expect(SRC(f)).not.toMatch(/decision_snapshot_candidates|from\("decision_snapshots"\)|viewDecisionExplanation/);
    expect(SRC("lib/decisionExplanations.ts")).toMatch(/hasPermission\(p\.role, "view_decisions"\)/);
  });
});

describe("remaining eligibility callers use the snapshot-recording helper", () => {
  it("invitation redemption, admission, renewal and both migration checks call enforceRulesRecorded (no raw enforceRules for join / lead-transfer), and fail closed with a 503-style refusal", () => {
    for (const f of ["lib/groupInvitationLinks.ts", "lib/groupAdmission.ts", "lib/groupRenewal.ts", "lib/groupMigration.ts"]) {
      const src = SRC(f); expect(src).toMatch(/enforceRulesRecorded\(/); expect(src).not.toMatch(/\benforceRules\(/); expect(src).toMatch(/DecisionSnapshotError/);
    }
    expect(SRC("lib/groupMigration.ts").match(/enforceRulesRecorded\(/g)).toHaveLength(2);
    expect(SRC("lib/groupInvitationLinks.ts")).toMatch(/fail\(503, "DECISION_SNAPSHOT_UNAVAILABLE"/); expect(SRC("lib/groupAdmission.ts")).toMatch(/httpStatus: 503, code: "DECISION_SNAPSHOT_UNAVAILABLE"/);
  });
});

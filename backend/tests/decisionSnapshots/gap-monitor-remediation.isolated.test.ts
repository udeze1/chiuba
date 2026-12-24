import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// Stage 2 remediation 2 and 3: (2) the Trust gap monitor has no look-back blind spot, cannot omit older unresolved failures through paging or row caps, and clears
// a gap only on an explicit resolution; (3) with the switch off, the scheduled checker and the watchdog report SKIPPED (feature disabled) through the REAL
// scheduler entry point (status "skipped", never "completed", never a failure, never paged), and the watchdog tells disabled / failed / executed apart.
// ISOLATED: in-memory database, ops-admin paging and system events are controlled stand-ins.

const alerts = vi.hoisted(() => ({ calls: [] as Array<{ type: string; payload: any }> }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (type: string, payload: any) => { alerts.calls.push({ type, payload }); return { recipientCount: 1, failedCount: 0, reachedAnyone: true }; } }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));

import { triggerJobNow } from "../../src/lib/scheduler";
import {
  runDecisionSnapshotGapCheck, verifyGapCheckCoverage, proveGapCheckExecuted, SNAPSHOT_GAP_CHECK_JOB, SNAPSHOT_GAP_WATCHDOG_JOB, PAGE_SIZE, SKIPPED_MARKER,
} from "../../src/lib/decisionSnapshotMonitor";
import { REMOVAL_GAP_ACTION, GAP_RESOLVED_ACTION, resolveSnapshotGap } from "../../src/lib/decisionSnapshotGaps";
import { db, resetAll, rpcHandlers, fakeSupabase, limits } from "../helpers/fakeMoney";

const T = (n: string): any[] => ((db as any)[n] ??= []);
const SRC = (p: string) => fs.readFileSync(path.join(__dirname, "..", "..", "src", p), "utf8");
const U = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
/** The in-memory database has no column defaults: give runs the start time the real table would. */
const stamp = () => { for (const r of T("scheduler_runs")) r.started_at ??= new Date().toISOString(); };
const noBandGaps = () => { rpcHandlers.report_decision_snapshot_gaps = () => ({ data: [], error: null }); };
const failure = (n: number, over: Record<string, unknown> = {}) => T("decision_snapshot_failures").push({ id: n, decision_key: `trust_band_change:${U(n)}:30_day:2026-01-01T00:00:00Z`, decision_type: "trust_band_change", created_at: "2026-01-01T00:00:00Z", ...over });
const snapshot = (key: string) => T("decision_snapshots").push({ id: `s-${key}`, decision_key: key });

beforeEach(() => {
  resetAll(); for (const k of Object.keys(rpcHandlers)) delete rpcHandlers[k]; alerts.calls = [];
  for (const t of ["decision_snapshot_failures", "decision_snapshots", "audit_logs", "scheduler_runs"]) (db as any)[t] = [];
  vi.spyOn(console, "log").mockImplementation(() => undefined); vi.spyOn(console, "warn").mockImplementation(() => undefined); vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => { delete process.env.ENABLE_DECISION_SNAPSHOTS; limits.maxRows = Infinity; vi.useRealTimers(); vi.restoreAllMocks(); });

describe("no look-back blind spot: an unresolved gap stays visible until it is explicitly resolved", () => {
  beforeEach(() => { process.env.ENABLE_DECISION_SNAPSHOTS = "true"; noBandGaps(); });

  it("a capture failure recorded a year ago is still reported (the old 72-hour window would have dropped it after 3 days)", async () => {
    failure(1, { created_at: "2025-11-01T00:00:00Z" });
    const r = await runDecisionSnapshotGapCheck(new Date("2026-11-01T00:00:00Z"));
    expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/^SNAPSHOT_GAPS unresolved=1 capture_failures=1/);
  });

  it("the Trust band query is asked from the beginning of time, not a window", async () => {
    const seen: any[] = []; rpcHandlers.report_decision_snapshot_gaps = (a: any) => { seen.push(a); return { data: [], error: null }; };
    await runDecisionSnapshotGapCheck(new Date("2026-11-01T00:00:00Z"));
    expect(seen[0].p_since).toBe("1970-01-01T00:00:00.000Z");
  });

  it("an old Trust band gap (from the database report) is reported, and capture_failure rows from that report are not double counted", async () => {
    rpcHandlers.report_decision_snapshot_gaps = () => ({ data: [{ gap_type: "trust_band_without_snapshot", subject_user_id: U(7) }, { gap_type: "capture_failure" }], error: null });
    const r = await runDecisionSnapshotGapCheck(); expect(r.errors[0]).toMatch(/unresolved=1 capture_failures=0 trust_band_without_snapshot=1/);
  });

  it("cleared ONLY by: a snapshot under the failed key, the Trust reconciler's late snapshot, or an explicit resolution; time and unrelated snapshots do not clear it", async () => {
    failure(1); failure(2); failure(3); failure(4); failure(5, { decision_type: "trust_maturity_change", decision_key: `trust_maturity_change:${U(5)}:30_day:2026-01-01T00:00:00Z` });
    snapshot(`trust_band_change:${U(1)}:30_day:2026-01-01T00:00:00Z`);                        // 1: same-key snapshot
    snapshot(`trust_band_change_late:${U(2)}:30_day:2026-01-01T00:00:00Z`);                  // 2: reconciler's late snapshot
    snapshot(`trust_band_change:${U(99)}:30_day:2026-05-01T00:00:00Z`);                      // unrelated: clears nothing
    await resolveSnapshotGap({ gapKey: `trust_band_change:${U(3)}:30_day:2026-01-01T00:00:00Z`, actorId: "admin-1", note: "reviewed" });   // 3: explicit
    const r = await runDecisionSnapshotGapCheck();
    expect(r.errors[0]).toMatch(/unresolved=2 capture_failures=2/);                         // 4 and the maturity failure (the late-band snapshot cannot clear a maturity gap)
    await resolveSnapshotGap({ gapKey: `trust_maturity_change:${U(5)}:30_day:2026-01-01T00:00:00Z`, actorId: "admin-1", note: "reviewed" });
    await resolveSnapshotGap({ gapKey: `trust_band_change:${U(4)}:30_day:2026-01-01T00:00:00Z`, actorId: "admin-1", note: "reviewed" });
    expect(await runDecisionSnapshotGapCheck()).toEqual({ success: true, errors: [] });
  });

  it("history is preserved: resolving a gap adds a row and never edits or removes a failure or gap record", async () => {
    failure(1); const before = JSON.stringify(T("decision_snapshot_failures"));
    await resolveSnapshotGap({ gapKey: (T("decision_snapshot_failures")[0] as any).decision_key, actorId: "admin-1", note: "ok" });
    expect(JSON.stringify(T("decision_snapshot_failures"))).toBe(before); expect(T("audit_logs")).toHaveLength(1);
    expect(T("audit_logs")[0]).toMatchObject({ action: GAP_RESOLVED_ACTION, user_id: "admin-1" });
  });
});

describe("large backlogs: paging and row caps cannot silently omit older unresolved failures", () => {
  beforeEach(() => { process.env.ENABLE_DECISION_SNAPSHOTS = "true"; noBandGaps(); });

  it(`with 1,300 failures and a 1,000-row response cap, an unresolved failure at position 1,200 (and the oldest, and the newest) is still found`, async () => {
    limits.maxRows = 1000;
    const N = 1300; const keyOf = (n: number) => `trust_band_change:${U(n)}:30_day:2026-01-01T00:00:00Z`;
    for (let n = 1; n <= N; n++) failure(n);
    const unresolved = new Set([1, 1200, N]);
    for (let n = 1; n <= N; n++) if (!unresolved.has(n)) snapshot(keyOf(n));
    expect(N).toBeGreaterThan(PAGE_SIZE * 2);
    const r = await runDecisionSnapshotGapCheck();
    expect(r.errors[0]).toMatch(/unresolved=3 capture_failures=3/); expect(r.errors[0]).toContain(`first=${keyOf(1)}`);
    for (const n of [1, 1200, N]) await resolveSnapshotGap({ gapKey: keyOf(n), actorId: "a", note: "ok" });
    expect(await runDecisionSnapshotGapCheck()).toEqual({ success: true, errors: [] });   // every one of the 1,300 was examined
  });

  it("a backlog of 700 leader-removal gap records pages correctly and each is reported once (duplicates collapse)", async () => {
    limits.maxRows = 1000;
    for (let n = 1; n <= 700; n++) for (let dup = 0; dup < 1 + (n % 2); dup++) T("audit_logs").push({ id: `a${n}-${dup}`, action: REMOVAL_GAP_ACTION, created_at: `2026-02-01T00:00:${String(n % 60).padStart(2, "0")}Z`, metadata: { gap_key: `leader_removal:m${n}` } });
    const r = await runDecisionSnapshotGapCheck(); expect(r.errors[0]).toMatch(/unresolved=700 .*leader_removals_without_snapshot=700/);
  });

  it("an error while paging is CHECKER_FAILED (never a truncated 'clean')", async () => {
    failure(1); const real = fakeSupabase.from;
    (fakeSupabase as any).from = (t: string) => t === "decision_snapshot_failures" ? ({ select: () => ({ order: () => ({ range: async () => ({ data: null, error: { message: "read timed out" } }) }) }) }) : real(t);
    try { const r = await runDecisionSnapshotGapCheck(); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/^CHECKER_FAILED: decision_snapshot_failures: read timed out/); expect(r.errors[0]).toMatch(/NOT been verified/); }
    finally { (fakeSupabase as any).from = real; }
  });

  it("a missing or failing gap report is CHECKER_FAILED, never clean", async () => {
    rpcHandlers.report_decision_snapshot_gaps = () => ({ data: null, error: { message: "function does not exist" } });
    expect((await runDecisionSnapshotGapCheck()).errors[0]).toMatch(/^CHECKER_FAILED: the gap report did not run/);
    rpcHandlers.report_decision_snapshot_gaps = () => { throw new Error("boom"); };
    expect((await runDecisionSnapshotGapCheck()).errors[0]).toMatch(/^CHECKER_FAILED: boom/);
  });

  it("the module is read-only", () => {
    const src = SRC("lib/decisionSnapshotMonitor.ts").split("\n").filter(l => !l.trim().startsWith("//")).join("\n");
    expect(src).not.toMatch(/rpc\("reconcile_trust_snapshot_gap"|\.insert\(|\.update\(|\.delete\(|\.upsert\(/);
    expect(src).not.toMatch(/SNAPSHOT_LOOKBACK_HOURS/);
    expect(src).not.toMatch(/decision_snapshot_failures"\)[^;]*\.(gte|gt|lt|lte)\(/);   // no time window on the failure read (the only .gte is the watchdog's run-log window)
  });
});

describe("switch OFF: skipped, not completed, not clean, not a failure", () => {
  it("the check returns skipped with the feature-disabled marker and reads nothing", async () => {
    let called = 0; rpcHandlers.report_decision_snapshot_gaps = () => { called++; return { data: [], error: null }; };
    failure(1);
    const r = await runDecisionSnapshotGapCheck();
    expect(r.success).toBe(true); expect(r.skipped).toBe(true); expect(r.errors[0]).toMatch(new RegExp(`^${SKIPPED_MARKER}`)); expect(r.errors[0]).toMatch(/NOT a clean result/); expect(called).toBe(0);
  });

  it("through the REAL scheduler: the run is recorded as 'skipped' (never 'completed' or 'failed'), nobody is paged, and the reason is stored", async () => {
    await triggerJobNow(SNAPSHOT_GAP_CHECK_JOB); await triggerJobNow(SNAPSHOT_GAP_WATCHDOG_JOB);
    for (const job of [SNAPSHOT_GAP_CHECK_JOB, SNAPSHOT_GAP_WATCHDOG_JOB]) {
      const runs = T("scheduler_runs").filter(r => r.job_name === job);
      expect(runs).toHaveLength(1); expect(runs[0].status).toBe("skipped"); expect(String(runs[0].errors?.[0])).toMatch(new RegExp(`^${SKIPPED_MARKER}`));
    }
    expect(alerts.calls).toHaveLength(0);
  });

  it("the manual trigger message says skipped, not completed", async () => {
    const r = await triggerJobNow(SNAPSHOT_GAP_CHECK_JOB); expect(r.message).toMatch(/skipped \(feature disabled/); expect(r.message).not.toMatch(/and completed/);
  });

  it("skipped runs prove nothing: switch on afterwards, the watchdog does NOT treat them as execution", async () => {
    await triggerJobNow(SNAPSHOT_GAP_CHECK_JOB); stamp();
    process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    const w = await verifyGapCheckCoverage(); expect(w.ok).toBe(false); expect(w.state).toBe("failed"); expect(w.reason).toMatch(/only produced skipped \(feature disabled\) runs/);
    expect(proveGapCheckExecuted({ status: "skipped", errors: [`${SKIPPED_MARKER}: x`] })).toBe(false);
  });
});

describe("the watchdog distinguishes disabled, failed and successfully executed", () => {
  const now = new Date("2026-11-02T12:00:00Z");
  const run = (status: string, errors: unknown[] | null, at: string) => T("scheduler_runs").push({ job_name: SNAPSHOT_GAP_CHECK_JOB, status, errors, started_at: at });

  it("DISABLED: ok=true with state 'disabled' and an explicit not-a-clean-result reason; through the scheduler it is a skipped run", async () => {
    const w = await verifyGapCheckCoverage(now); expect(w).toMatchObject({ ok: true, state: "disabled" }); expect(w.reason).toMatch(/NOT a clean result/);
  });
  it("FAILED: never ran / started but never finished / CHECKER_FAILED / only skipped / unreadable run log", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    expect(await verifyGapCheckCoverage(now)).toMatchObject({ ok: false, state: "failed" });
    run("running", null, "2026-11-02T10:00:00Z"); expect((await verifyGapCheckCoverage(now)).reason).toMatch(/none completed/);
    run("failed", ["CHECKER_FAILED: x"], "2026-11-02T10:30:00Z"); expect((await verifyGapCheckCoverage(now)).ok).toBe(false);
    const real = fakeSupabase.from; (fakeSupabase as any).from = (t: string) => t === "scheduler_runs" ? ({ select: () => ({ eq: () => ({ gte: () => ({ order: async () => ({ data: null, error: { message: "log down" } }) }) }) }) }) : real(t);
    try { expect(await verifyGapCheckCoverage(now)).toMatchObject({ ok: false, state: "failed" }); } finally { (fakeSupabase as any).from = real; }
  });
  it("EXECUTED: a completed clean run, or a run that finished and reported gaps; too old does not count", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true";
    run("completed", null, "2026-11-02T09:00:00Z"); expect(await verifyGapCheckCoverage(now)).toEqual({ ok: true, state: "executed" });
    resetAll(); (db as any).scheduler_runs = [];
    run("failed", ["SNAPSHOT_GAPS unresolved=1 capture_failures=1"], "2026-11-02T11:00:00Z"); expect((await verifyGapCheckCoverage(now)).state).toBe("executed");
    resetAll(); (db as any).scheduler_runs = []; run("completed", null, "2026-11-01T01:00:00Z"); expect((await verifyGapCheckCoverage(now)).state).toBe("failed");
  });
  it("through the scheduler with the switch ON: a failed watchdog is a failed run and pages; an executed one is completed and quiet", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; noBandGaps();
    await triggerJobNow(SNAPSHOT_GAP_WATCHDOG_JOB);                                   // nothing has run: failed + paged
    expect(T("scheduler_runs").filter(r => r.job_name === SNAPSHOT_GAP_WATCHDOG_JOB)[0].status).toBe("failed"); expect(alerts.calls.length).toBeGreaterThan(0);
    alerts.calls = [];
    await triggerJobNow(SNAPSHOT_GAP_CHECK_JOB); stamp();                             // a clean run now exists
    expect(T("scheduler_runs").filter(r => r.job_name === SNAPSHOT_GAP_CHECK_JOB)[0].status).toBe("completed");
    (db as any).scheduler_runs = (db as any).scheduler_runs.filter((r: any) => r.job_name === SNAPSHOT_GAP_CHECK_JOB);
    await triggerJobNow(SNAPSHOT_GAP_WATCHDOG_JOB);
    expect(T("scheduler_runs").filter(r => r.job_name === SNAPSHOT_GAP_WATCHDOG_JOB)[0].status).toBe("completed"); expect(alerts.calls).toHaveLength(0);
  });
  it("with gaps present the check run FAILS and pages (switch on); a real gap is never reported as skipped", async () => {
    process.env.ENABLE_DECISION_SNAPSHOTS = "true"; noBandGaps(); failure(1);
    await triggerJobNow(SNAPSHOT_GAP_CHECK_JOB);
    const row = T("scheduler_runs").filter(r => r.job_name === SNAPSHOT_GAP_CHECK_JOB)[0]; expect(row.status).toBe("failed"); expect(String(row.errors[0])).toMatch(/^SNAPSHOT_GAPS/);
    expect(alerts.calls.length).toBeGreaterThan(0);
  });
});

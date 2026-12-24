import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// W46: the scheduled STR reconciliation and its missed-run watchdog, on the existing scheduler. REAL: runStrReconciliationJob, verifyStrReconciliationCoverage, the job-alerting list. SIMULATED: the database and audit writer.
// Pins: INERT unless STR_RECONCILIATION_ENABLED is "true" (reported skipped, never completed); repairs and reports; unreadable data FAILS; a gap that survives a re-draft FAILS; a missed or never-completed run is detected by the watchdog; production refuses the switch unless approved.
// Cadence is a placeholder pending founder decision D-W44-1. Evidence class: SIMULATED. Not shown: a real scheduler run, a real page.
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ cases: [] as Row[], strs: [] as Row[], runs: [] as Row[], strInsertFails: false, casesUnreadable: false, runsUnreadable: false }));
vi.mock("../../src/lib/supabase", () => {
  const from = (t: string) => {
    let op = "select"; let payload: Row = {}; const f: ((r: Row) => boolean)[] = [];
    const table = () => (t === "aml_cases" ? h.cases : t === "scheduler_runs" ? h.runs : h.strs);
    const b: Record<string, unknown> = {};
    b.select = () => b; b.insert = (p: Row) => { op = "insert"; payload = p; return b; };
    b.eq = (c: string, v: unknown) => { f.push(r => r[c] === v); return b; }; b.in = (c: string, vs: unknown[]) => { f.push(r => vs.includes(r[c])); return b; };
    b.gte = (c: string, v: unknown) => { f.push(r => typeof v === "number" ? Number(r[c]) >= v : String(r[c]) >= String(v)); return b; }; b.order = () => b; b.limit = () => b;
    b.then = (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve().then(() => {
      if (op === "insert") { if (h.strInsertFails) return { data: null, error: { message: "insert failed" } }; table().push({ id: `str-${table().length + 1}`, ...payload }); return { data: null, error: null }; }
      if (t === "aml_cases" && h.casesUnreadable) return { data: null, error: { message: "unreadable" } };
      if (t === "scheduler_runs" && h.runsUnreadable) return { data: null, error: { message: "unreadable" } };
      return { data: table().filter(r => f.every(x => x(r))), error: null };
    }).then(res, rej);
    return b;
  };
  return { supabase: { from } };
});
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => undefined }));
import { runStrReconciliationJob, verifyStrReconciliationCoverage, proveReconciliationExecuted, STR_RECONCILE_JOB, strReconciliationEnabled } from "../../src/lib/strReconciliation";
import { ESSENTIAL_JOBS } from "../../src/lib/jobAlerting";
import { ACTIVATION_SWITCHES, unapprovedActivations } from "../../src/lib/productionReadinessGate";

const ON = { STR_RECONCILIATION_ENABLED: "true" };
const kase = (id: string, over: Row = {}) => ({ id, user_id: "u1", case_status: "open", priority: 4, reason: "r", linked_risk_score: 80, metadata: { auto_escalated: true, patterns: "p", evidence: [] }, ...over });
const NOW = new Date("2026-12-14T12:00:00Z");
beforeEach(() => { h.cases.length = 0; h.strs.length = 0; h.runs.length = 0; h.strInsertFails = false; h.casesUnreadable = false; h.runsUnreadable = false; vi.spyOn(console, "error").mockImplementation(() => undefined); });

describe("the job", () => {
  it("is OFF by default: skipped, reads and writes nothing, and says it is NOT checking", async () => {
    h.cases.push(kase("c1")); for (const env of [{}, { STR_RECONCILIATION_ENABLED: "" }, { STR_RECONCILIATION_ENABLED: "1" }, { STR_RECONCILIATION_ENABLED: "TRUE" }]) { const r = await runStrReconciliationJob(env); expect(r).toMatchObject({ success: true, skipped: true }); expect(r.errors[0]).toMatch(/NOT being checked/); }
    expect(h.strs).toHaveLength(0); expect(strReconciliationEnabled({})).toBe(false);
  });
  it("enabled and nothing missing: completes clean", async () => { h.cases.push(kase("c1")); h.strs.push({ risk_reference_id: "c1", status: "draft" }); expect(await runStrReconciliationJob(ON)).toEqual({ success: true, errors: [] }); });
  it("enabled with a gap: repairs it against that case and completes (the repair is audited by the reconciliation)", async () => {
    h.cases.push(kase("c1")); expect(await runStrReconciliationJob(ON)).toEqual({ success: true, errors: [] }); expect(h.strs).toHaveLength(1); expect(h.strs[0]).toMatchObject({ risk_reference_id: "c1", status: "draft" });
  });
  it("a gap that survives the re-draft FAILS the job, naming the case ids (so it pages)", async () => {
    h.cases.push(kase("c1")); h.strInsertFails = true; const r = await runStrReconciliationJob(ON); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/^STR_DRAFTS_STILL_MISSING: 1 critical AML case\(s\)/); expect(r.errors[0]).toContain("c1");
  });
  it("unreadable cases FAIL the job; they are never reported as 'nothing missing'", async () => { h.casesUnreadable = true; const r = await runStrReconciliationJob(ON); expect(r.success).toBe(false); expect(r.errors[0]).toMatch(/^STR_RECONCILIATION_FAILED/); });
  it("never re-drafts a case a person decided", async () => { h.cases.push(kase("c1", { case_status: "closed" })); expect(await runStrReconciliationJob(ON)).toEqual({ success: true, errors: [] }); expect(h.strs).toHaveLength(0); });
});

describe("the missed-run watchdog", () => {
  const run = (status: string, minsAgo: number, errors: string[] = []) => h.runs.push({ job_name: STR_RECONCILE_JOB, status, errors, started_at: new Date(NOW.getTime() - minsAgo * 60_000).toISOString() });
  it("switch off: skipped, not verified, not a failure", async () => { expect(await verifyStrReconciliationCoverage({}, NOW)).toMatchObject({ ok: true, skipped: true }); });
  it("enabled and a completed run inside the window: ok", async () => { run("completed", 30); expect(await verifyStrReconciliationCoverage(ON, NOW)).toEqual({ ok: true }); });
  it("enabled and NO run in the window: fails as a missed execution", async () => { run("completed", 60 * 24); const r = await verifyStrReconciliationCoverage(ON, NOW); expect(r.ok).toBe(false); expect(r.reason).toMatch(/missed execution/); });
  it("enabled and the runs only failed, were skipped or are stuck running: fails (a skipped run proves nothing)", async () => {
    run("failed", 10, ["STR_RECONCILIATION_FAILED: x"]); run("skipped", 20); run("running", 30); const r = await verifyStrReconciliationCoverage(ON, NOW); expect(r.ok).toBe(false); expect(r.reason).toMatch(/none completed/);
  });
  it("a run that executed and reported a real gap counts as having executed", async () => { run("failed", 10, ["STR_DRAFTS_STILL_MISSING: 1 critical AML case(s)"]); expect((await verifyStrReconciliationCoverage(ON, NOW)).ok).toBe(true); expect(proveReconciliationExecuted({ status: "failed", errors: ["STR_RECONCILIATION_FAILED: x"] })).toBe(false); });
  it("an unreadable run log fails the watchdog (execution cannot be confirmed)", async () => { h.runsUnreadable = true; expect((await verifyStrReconciliationCoverage(ON, NOW)).ok).toBe(false); });
});

describe("registration", () => {
  it("both jobs are essential (a failure pages once per window) and the switch is a production activation switch the founder must approve", () => {
    expect(ESSENTIAL_JOBS.has("str_draft_reconciliation")).toBe(true); expect(ESSENTIAL_JOBS.has("str_draft_reconciliation_watchdog")).toBe(true);
    expect(ACTIVATION_SWITCHES).toContain("STR_RECONCILIATION_ENABLED"); expect(unapprovedActivations({ STR_RECONCILIATION_ENABLED: "true" })).toEqual(["STR_RECONCILIATION_ENABLED"]); expect(unapprovedActivations({ STR_RECONCILIATION_ENABLED: "true", LAUNCH_ACTIVATIONS_APPROVED: "STR_RECONCILIATION_ENABLED" })).toEqual([]);
  });
  it("the scheduler registers both jobs, each running the functions tested here", () => {
    const src = fs.readFileSync(path.resolve(__dirname, "../../src/lib/scheduler.ts"), "utf8");
    expect(src).toContain("name:        STR_RECONCILE_JOB"); expect(src).toContain("run:         () => runStrReconciliationJob()"); expect(src).toContain("name:        STR_RECONCILE_WATCHDOG_JOB"); expect(src).toContain("verifyStrReconciliationCoverage()");
  });
});

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import cron from "node-cron";

// W47: the STR reconciliation and its watchdog driven through the REAL scheduler (lock, run log, status mapping, essential-job paging), not just the functions. REAL: scheduler.ts executeJob/triggerJobNow, strReconciliation,
// compliance.generateStr, jobAlerting. SIMULATED: the database (in memory, with the scheduler's one-running-row-per-job rule), the audit writer, the operations alert (captured, not sent), node-cron (no timer fires).
// This shows how the pieces behave TOGETHER on the existing scheduler. It does NOT show a real scheduled run, a real database, or a delivered page: those stay unverified. Cadence remains a placeholder (D-W44-1).
type Row = Record<string, unknown>;
const h = vi.hoisted(() => ({ db: null as unknown as import("../helpers/memDb").MemDb, alerts: [] as { t: string; p: Record<string, unknown> }[], strInsertFails: false }));
vi.mock("../../src/lib/supabase", async () => {
  const { MemDb } = await import("../helpers/memDb"); h.db = new MemDb();
  h.db.partialUnique.scheduler_runs = (existing, row) => row.status === "running" && existing.some(r => r.job_name === row.job_name && r.status === "running");
  const supabase = { from: (t: string) => {
    const b = h.db.from(t) as Record<string, any>; const insert = b.insert;
    b.insert = (p: Row) => { if (t === "str_reports" && h.strInsertFails) { const x = h.db.from("never"); (x as any).insert(p); return { select: () => x, then: (res: any) => Promise.resolve({ data: null, error: { message: "insert failed" } }).then(res) }; } return insert(t === "scheduler_runs" ? { id: crypto.randomUUID(), started_at: new Date().toISOString(), ...p } : p); };
    return b;
  }, rpc: async () => ({ data: null, error: null }), auth: { admin: {} } };
  return { supabase, createAuthClient: () => supabase };
});
vi.mock("../../src/lib/audit", () => ({ recordAudit: async () => undefined }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (t: string, p: Record<string, unknown>) => { h.alerts.push({ t, p }); return { recipientCount: 1, failedCount: 0, reachedAnyone: true }; } }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));
import { startScheduler, triggerJobNow, stopScheduler, waitForRunningJobs } from "../../src/lib/scheduler";

const RECON = "str_draft_reconciliation"; const WATCH = "str_draft_reconciliation_watchdog";
const runs = (job: string) => h.db.rows("scheduler_runs").filter(r => r.job_name === job) as Row[];
const kase = (id: string) => ({ id, user_id: "u1", case_status: "open", priority: 4, reason: "r", linked_risk_score: 80, metadata: { auto_escalated: true, patterns: "p", evidence: [] } });
const SAVED = process.env.STR_RECONCILIATION_ENABLED;
beforeEach(() => { h.db.reset(); h.alerts.length = 0; h.strInsertFails = false; vi.spyOn(cron, "schedule").mockImplementation((() => ({ stop: () => undefined })) as any); for (const m of ["error", "log", "warn"] as const) vi.spyOn(console, m).mockImplementation(() => undefined); startScheduler(); h.db.rows("scheduler_runs").length = 0; });
afterEach(async () => { if (SAVED === undefined) delete process.env.STR_RECONCILIATION_ENABLED; else process.env.STR_RECONCILIATION_ENABLED = SAVED; stopScheduler(); await waitForRunningJobs(2000, 20); });
const settle = () => new Promise(r => setTimeout(r, 30));

describe("switch OFF (the shipped default)", () => {
  it("both jobs record 'skipped', never 'completed'; nothing is drafted; nobody is paged", async () => {
    delete process.env.STR_RECONCILIATION_ENABLED; h.db.rows("aml_cases").push(kase("c1"));
    await triggerJobNow(RECON); await triggerJobNow(WATCH); await settle();
    expect(runs(RECON).map(r => r.status)).toEqual(["skipped"]); expect(runs(WATCH).map(r => r.status)).toEqual(["skipped"]); expect(h.db.rows("str_reports")).toHaveLength(0); expect(h.alerts).toHaveLength(0);
  });
});

describe("switch ON (as a rehearsal would run it)", () => {
  beforeEach(() => { process.env.STR_RECONCILIATION_ENABLED = "true"; });
  it("a missed draft is found and repaired against its own case; the run is 'completed' and the watchdog then sees a completed run; no page", async () => {
    h.db.rows("aml_cases").push(kase("c1")); await triggerJobNow(RECON); await triggerJobNow(WATCH); await settle();
    expect(runs(RECON).map(r => r.status)).toEqual(["completed"]); expect(h.db.rows("str_reports")).toHaveLength(1); expect(h.db.rows("str_reports")[0]).toMatchObject({ risk_reference_id: "c1", status: "draft" });
    expect(runs(WATCH).map(r => r.status)).toEqual(["completed"]); expect(h.alerts).toHaveLength(0);
  });
  it("a run that cannot repair the gap is 'failed' with the marker, PAGES through the essential-job path, and still counts as having executed for the watchdog", async () => {
    h.db.rows("aml_cases").push(kase("c1")); h.strInsertFails = true; const r = await triggerJobNow(RECON); await settle();
    expect(r.result?.success).toBe(false); expect(runs(RECON)[0]).toMatchObject({ status: "failed" }); expect(String((runs(RECON)[0].errors as string[])[0])).toMatch(/^STR_DRAFTS_STILL_MISSING/);
    expect(h.alerts.some(a => a.t === "scheduled_job_failure_alert" && a.p.jobName === RECON)).toBe(true);
    await triggerJobNow(WATCH); expect(runs(WATCH).map(r => r.status)).toEqual(["completed"]);
  });
  it("a MISSED run: with no run inside the window the watchdog fails and pages 'missed execution'", async () => {
    h.db.rows("scheduler_runs").push({ id: "old", job_name: RECON, status: "completed", started_at: new Date(Date.now() - 48 * 3_600_000).toISOString(), errors: null });
    const r = await triggerJobNow(WATCH); await settle();
    expect(r.result?.success).toBe(false); expect(runs(WATCH)[0]).toMatchObject({ status: "failed" }); expect(String((runs(WATCH)[0].errors as string[])[0])).toMatch(/missed execution/);
    expect(h.alerts.some(a => a.p.jobName === WATCH)).toBe(true);
  });
  it("a case a person closed is left alone even when the job runs", async () => {
    h.db.rows("aml_cases").push({ ...kase("c1"), case_status: "closed" }); await triggerJobNow(RECON); expect(h.db.rows("str_reports")).toHaveLength(0); expect(runs(RECON).map(r => r.status)).toEqual(["completed"]);
  });
});

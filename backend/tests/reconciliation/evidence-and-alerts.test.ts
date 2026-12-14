import { describe, it, expect, vi, beforeEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

// (1) The judge of a night's scheduler evidence: what must be true for "ran unattended and completely", and each way it can
// fail. Pure. (2) The admin alert hand-off: an alert that reaches nobody is loud. In-memory database; no network.

const emitted = vi.hoisted(() => ({ calls: [] as any[], failFor: new Set<string>() }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/events", () => ({
  emitEvent: async (e: any) => { emitted.calls.push(e); if (emitted.failFor.has(e.aggregateId)) throw new Error("events table unavailable"); return { id: "e" }; },
}));

import { evaluateSchedulerEvidence, suggestBudgetsMinutes, watInstant, HEADROOM_FACTOR, type SchedulerRunRow, type ReconRunRow } from "../../src/lib/reconciliationEvidence";
import { REQUIRED_CHECKS } from "../../src/lib/reconciliation";
import { RECONCILIATION_GROUPS, SETTLEMENT_BATCH_CRON, COVERAGE_WATCHDOG_CRON } from "../../src/lib/reconciliationSchedule";
import { alertOpsAdmins } from "../../src/lib/opsAlerts";
import { db, fakeSupabase, resetAll } from "../helpers/fakeMoney";

const DATE = "2026-11-03";
const at = (minuteOfDay: number, extraSeconds = 0) => watInstant(DATE, minuteOfDay) + extraSeconds * 1000;
const iso = (ms: number) => new Date(ms).toISOString();

/** A clean night: every job on time, every check done quickly. */
function cleanNight() {
  const scheduler: SchedulerRunRow[] = [];
  const recon: ReconRunRow[] = [];
  for (const g of RECONCILIATION_GROUPS) {
    let cursor = at(g.startMinuteOfDay, 5);
    for (const t of g.types) {
      recon.push({ id: `r-${t}`, run_type: t, status: "completed", started_at: iso(cursor), completed_at: iso(cursor + 60_000), metadata: { checks_run: [t] } });
      cursor += 60_000;
    }
    scheduler.push({ job_name: g.name, status: "completed", started_at: iso(at(g.startMinuteOfDay, 5)), completed_at: iso(cursor), duration_ms: cursor - at(g.startMinuteOfDay, 5) });
  }
  const minute = (cron: string) => { const [m, h] = cron.split(" "); return Number(h) * 60 + Number(m); };
  scheduler.push({ job_name: "settlement_batch_processing", status: "completed", started_at: iso(at(minute(SETTLEMENT_BATCH_CRON), 3)), completed_at: iso(at(minute(SETTLEMENT_BATCH_CRON), 20)), duration_ms: 17_000 });
  scheduler.push({ job_name: "reconciliation_coverage_watchdog", status: "completed", started_at: iso(at(minute(COVERAGE_WATCHDOG_CRON), 2)), completed_at: iso(at(minute(COVERAGE_WATCHDOG_CRON), 4)), duration_ms: 2_000 });
  return { scheduler, recon };
}
const judge = (s: SchedulerRunRow[], r: ReconRunRow[]) => evaluateSchedulerEvidence({ watDate: DATE, schedulerRuns: s, reconRuns: r });
const failing = (rep: ReturnType<typeof judge>) => rep.items.filter(i => !i.ok).map(i => i.id);

describe("scheduler evidence for one night", () => {
  it("a clean night passes, with a measured runtime for every one of the 11 required checks", () => {
    const { scheduler, recon } = cleanNight();
    const rep = judge(scheduler, recon);
    expect(failing(rep)).toEqual([]);
    expect(rep.ok).toBe(true);
    expect(Object.keys(rep.runtimeSeconds).sort()).toEqual([...REQUIRED_CHECKS].sort());
    expect(Object.values(rep.runtimeSeconds).every(v => v === 60)).toBe(true);
  });

  it("a job that never ran is a failure, not an absence", () => {
    const { scheduler, recon } = cleanNight();
    const rep = judge(scheduler.filter(s => s.job_name !== "recon_groups"), recon);
    expect(failing(rep)).toContain("recon_groups: ran");
  });

  it("a job that ran twice shows the lock did not hold", () => {
    const { scheduler, recon } = cleanNight();
    scheduler.push({ ...scheduler[0], started_at: iso(at(2 * 60, 90)) });
    expect(failing(judge(scheduler, recon))).toContain("recon_ledger: ran exactly once");
  });

  it("a job that started late, failed, or ran past its timeout is a failure", () => {
    const { scheduler, recon } = cleanNight();
    scheduler.find(s => s.job_name === "recon_provider")!.started_at = iso(at(3 * 60 + 30, 20 * 60));
    scheduler.find(s => s.job_name === "recon_controls")!.status = "failed";
    scheduler.find(s => s.job_name === "recon_groups")!.duration_ms = 11 * 60_000;
    const f = failing(judge(scheduler, recon));
    expect(f).toContain("recon_provider: started on time");
    expect(f).toContain("recon_controls: completed successfully");
    expect(f).toContain("recon_groups: finished inside its timeout");
  });

  it("two jobs whose runs overlap are caught even if each is individually fine", () => {
    const { scheduler, recon } = cleanNight();
    const j = scheduler.find(s => s.job_name === "recon_ledger")!;
    j.duration_ms = 31 * 60_000;                        // runs into recon_transactions' 02:30 start
    expect(failing(judge(scheduler, recon))).toContain("no two reconciliation jobs overlapped");
  });

  it("a required check with no completed run is named; a run that FAILED is called out", () => {
    const { scheduler, recon } = cleanNight();
    const mirror = recon.find(r => r.run_type === "mfb_mirror")!;
    mirror.status = "failed";
    const rep = judge(scheduler, recon);
    expect(failing(rep)).toContain("check mfb_mirror: completed");
    expect(rep.items.find(i => i.id === "check mfb_mirror: completed")!.detail).toMatch(/a run FAILED/);
    expect(rep.runtimeSeconds.mfb_mirror).toBeNull();
  });

  it("a check counts as covered by a combined run that lists it", () => {
    const { scheduler, recon } = cleanNight();
    const rest = recon.filter(r => r.run_type !== "suspense_age" && r.run_type !== "reserve_reconciliation");
    rest.push({ id: "full", run_type: "full", status: "completed", started_at: iso(at(3 * 60 + 55, 5)), completed_at: iso(at(3 * 60 + 56)), metadata: { checks_run: ["suspense_age", "reserve_reconciliation"] } });
    const rep = judge(scheduler, rest);
    expect(failing(rep).filter(f => f.startsWith("check "))).toEqual([]);
  });

  it("runs outside the night's window do not count (yesterday's success is not tonight's)", () => {
    const { scheduler, recon } = cleanNight();
    const shifted = recon.map(r => ({ ...r, started_at: iso(Date.parse(r.started_at) - 24 * 3_600_000) }));
    expect(failing(judge(scheduler, shifted)).filter(f => f.startsWith("check ")).length).toBe(REQUIRED_CHECKS.length);
  });

  it("headroom: a group whose checks used more than half their budget fails, because the budget would not survive growth", () => {
    const { scheduler, recon } = cleanNight();
    for (const r of recon.filter(x => x.run_type === "unbalanced_transaction")) r.completed_at = iso(Date.parse(r.started_at) + 21 * 60_000);   // 21 min of a 40-min budget, plus 1 min
    const rep = judge(scheduler, recon);
    expect(failing(rep)).toContain(`recon_transactions: budget has ${HEADROOM_FACTOR}x headroom`);
  });

  it("budgets suggested from measurements are twice the group's total, in 5-minute steps, never below 5", () => {
    const runtime = Object.fromEntries(REQUIRED_CHECKS.map(c => [c, 60])) as Record<string, number | null>;
    runtime.ledger_balance = 552; runtime.hash_chain_integrity = 76;
    const s = suggestBudgetsMinutes(runtime);
    expect(s.recon_ledger).toBe(25);                    // (552+76)*2 = 1256 s = 20.9 min -> 25
    expect(s.recon_groups).toBe(5);
    runtime.mfb_mirror = null;
    expect(suggestBudgetsMinutes(runtime).recon_provider).toBeNull();
  });

  it("the expected timeouts used here are the ones the scheduler actually has", () => {
    const src = fs.readFileSync(path.join(__dirname, "..", "..", "src", "lib", "scheduler.ts"), "utf8");
    expect(src).toMatch(/name:\s+"settlement_batch_processing"[\s\S]{0,1500}?timeoutMs:\s+5 \* 60 \* 1000/);
    expect(src).toMatch(/name:\s+"reconciliation_coverage_watchdog"[\s\S]{0,1500}?timeoutMs:\s+2 \* 60 \* 1000/);
  });
});

describe("the admin alert hand-off", () => {
  beforeEach(() => {
    resetAll(); emitted.calls.length = 0; emitted.failFor.clear(); vi.restoreAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
  });
  const admins = (...ids: string[]) => ((db as any).admin_users = ids.map(user_id => ({ id: `a-${user_id}`, user_id, is_active: true })));

  it("an event per active admin, each addressed to that admin, with the finding's details", async () => {
    admins("u1", "u2"); ((db as any).admin_users as any[]).push({ id: "x", user_id: "u3", is_active: false });
    const r = await alertOpsAdmins("reconciliation_critical_finding", { runId: "run-1", criticalCount: 2 });
    expect(r).toEqual({ recipientCount: 2, failedCount: 0, reachedAnyone: true });
    expect(emitted.calls.map(c => c.aggregateId).sort()).toEqual(["u1", "u2"]);
    expect(emitted.calls[0]).toMatchObject({ eventType: "reconciliation_critical_finding", payload: { runId: "run-1", criticalCount: 2 }, source: "system_ops_alert" });
  });

  it("NO active admin: the alert reaches nobody and says so, loudly", async () => {
    admins();
    const r = await alertOpsAdmins("reconciliation_critical_finding", { runId: "run-1" });
    expect(r.reachedAnyone).toBe(false);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/NOT SENT: there is no active admin/));
  });

  it("the admin list unreadable: reaches nobody, loudly", async () => {
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      if (t !== "admin_users") return real(t);
      const b: any = { select: () => b, eq: () => b, then: (res: any) => Promise.resolve({ data: null, error: { message: "timeout" } }).then(res) };
      return b;
    });
    const r = await alertOpsAdmins("scheduled_job_failure_alert", { jobName: "recon_ledger" });
    expect(r.reachedAnyone).toBe(false);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/NOT SENT: could not resolve the active admins \(timeout\)/));
  });

  it("some hand-offs failing is counted, and the others still go out; ALL failing is reported as not sent", async () => {
    admins("u1", "u2", "u3"); emitted.failFor.add("u2");
    const some = await alertOpsAdmins("reconciliation_critical_finding", {});
    expect(some).toEqual({ recipientCount: 3, failedCount: 1, reachedAnyone: true });
    expect(emitted.calls.filter(c => c.aggregateId !== "u2")).toHaveLength(2);
    emitted.failFor.add("u1"); emitted.failFor.add("u3");
    const all = await alertOpsAdmins("reconciliation_critical_finding", {});
    expect(all.reachedAnyone).toBe(false);
    expect(console.error).toHaveBeenCalledWith(expect.stringMatching(/NOT SENT: handing it to all 3 admin/));
  });
});

import { describe, it, expect, vi, beforeAll, afterAll } from "vitest";
const cronCalls = vi.hoisted(() => ({ calls: [] as Array<{ expr: string; opts: any }> }));
vi.mock("node-cron", () => ({ default: { schedule: (expr: string, _fn: unknown, opts: any) => { cronCalls.calls.push({ expr, opts }); return { stop: () => undefined }; } } }));
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { supabase } from "../../src/lib/supabase";
import { createTestUser } from "../helpers/testUser";
import { testDb } from "../helpers/targetDb";
import { triggerJobNow, getSchedulerStatus, startScheduler, stopScheduler } from "../../src/lib/scheduler";
import { runFinancialIntegrityMonitor, checkMonitorFreshness, defaultDeps, MONITOR_RUN_TYPE, MONITOR_JOB } from "../../src/lib/financialIntegrityMonitor";

// LR-016 (Day 16): the monitor job against a REAL disposable PostgreSQL that carries migration file 3 (the read-only report function), through the real PostgREST as service_role. Proves: the run is recorded, the report is complete, the job changes NO financial
// record, a critical verdict hands an alert to the REAL notification pipeline (a canonical event per active admin), an alert that reaches nobody is recorded and retried, an unchanged critical set is not re-alerted, the watchdog catches a stale,
// failed or never-completed run, and a failing monitor is recorded as a failed run. HAND-OFF to the pipeline is proven here; DELIVERY to a person's device is NOT (no push provider or staging project is available).
const LOCAL = /^http:\/\/127\.0\.0\.1/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);
const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb(), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
// a fingerprint of every financial record the monitor must NOT touch
const fin = () => sql(`select (select count(*) from accounts)||'|'||(select coalesce(sum(balance),0) from accounts)||'|'||(select count(*) from ledger_entries)||'|'||(select coalesce(max(created_at)::text,'') from ledger_entries)||'|'||(select count(*) from transactions)||'|'||(select count(*) from transactions where status::text='success')||'|'||(select coalesce(sum(total_amount),0) from transactions)||'|'||(select count(*) from payment_references)||'|'||(select count(*) from liquidity_events)||'|'||(select count(*) from chargeback_cases)`);
const monitorRuns = () => Number(sql(`select count(*) from reconciliation_runs where run_type='${MONITOR_RUN_TYPE}'`));
const lastRun = () => JSON.parse(sql(`select coalesce((select row_to_json(r) from (select status, metadata from reconciliation_runs where run_type='${MONITOR_RUN_TYPE}' order by started_at desc limit 1) r)::text,'{}')`)) as { status?: string; metadata?: Record<string, any> };
const report = () => JSON.parse(sql("select financial_integrity_report('{}', 20, '{}')::text")) as Record<string, any>;
const f21 = () => (report().checks as Array<{ key: string; findings: number }>).find(c => c.key === "F21")!.findings;
const adminEvents = (adminId: string) => Number(sql(`select count(*) from events where event_type='reconciliation_critical_finding' and aggregate_id='${adminId}'`));

let orgId = ""; let adminId = ""; let adminRow = "";
// A CONTROLLED CRITICAL condition without touching any financial record: the success-requires-ledger guard trigger is disabled for the duration of the test (check F06 "database controls" is critical when a guard trigger is missing or disabled),
// and re-enabled in afterAll. Nothing in the ledger, accounts or transactions is read-modified.
const GUARD = "trg_guard_success_requires_ledger";
beforeAll(async () => {
  if (!LOCAL) return;
  const { data } = await supabase.from("admin_roles").select("org_id").limit(1).single(); orgId = (data as any).org_id;
  sql(`alter table public.transactions enable trigger ${GUARD}`);   // start from the normal state
  sql(`delete from reconciliation_runs where run_type='${MONITOR_RUN_TYPE}'`);
  sql(`delete from scheduler_runs where job_name='${MONITOR_JOB}'`);   // this test's own scheduler records, reset so it is repeatable   // reset THIS test's own ops records so it is repeatable on a disposable database
  vi.spyOn(console, "error").mockImplementation(() => {}); vi.spyOn(console, "warn").mockImplementation(() => {}); vi.spyOn(console, "log").mockImplementation(() => {});
});
afterAll(async () => { if (LOCAL) sql(`alter table public.transactions enable trigger ${GUARD}`); if (LOCAL && adminRow) await supabase.from("admin_users").update({ is_active: false }).eq("id", adminRow); });   // staff rows are deactivated, never deleted

d("financial-integrity monitor job on a real database", () => {
  it("0 PRECONDITIONS: the read-only report function exists and is STABLE (it cannot write), no financial_integrity run exists yet so F21 is reported, and no admin is active", () => {
    expect(sql("select provolatile::text from pg_proc where proname='financial_integrity_report'")).toBe("s");
    expect(sql("select count(*) from admin_users where is_active")).toBe("0");
    expect(monitorRuns()).toBe(0); expect(f21()).toBe(1);
    expect(report().verdict, "the healthy fixture database is not critical").not.toBe("critical");
  });

  it("1 REAL RUN with nobody to alert: a complete report is recorded as a COMPLETED run (so F21 clears), NO financial record changes, and the critical alert that reached nobody is recorded as NOT delivered and fails the job", async () => {
    sql(`alter table public.transactions disable trigger ${GUARD}`);   // induce the controlled critical finding (F06)
    const before = fin(); const r = await runFinancialIntegrityMonitor();
    expect(fin(), "the monitor changed no financial record").toBe(before);
    const run = lastRun(); expect(run.status).toBe("completed"); const md = run.metadata!;
    expect(md.declared_checks).toBe(md.executed_checks); expect(md.executed_checks).toBeGreaterThanOrEqual(18); expect(md.verdict).toBe("critical");
    expect(md.alert).toMatchObject({ attempted: true, reachedAnyone: false, recipientCount: 0 }); expect(md.alerted_fingerprint).toBeNull();
    expect(r.success, "an undelivered critical alert fails the job so it is visible").toBe(false); expect(r.errors.join(" ")).toMatch(/NOBODY/);
    expect(monitorRuns()).toBe(1); expect(f21(), "a completed run is on record").toBe(0);
  });

  it("2 With an active admin the SAME critical findings are alerted on the next run: a canonical event is handed to the notification pipeline for that admin, identifiers and counts only; the run record marks the fingerprint alerted", async () => {
    const u = await createTestUser(`mon-admin-${randomUUID().slice(0, 6)}`); adminId = u.userId;
    const { data: role, error: re } = await supabase.from("admin_roles").insert({ org_id: orgId, name: `zz_test_mon_${Date.now()}`, permissions: {} }).select("id").single(); if (re || !role) throw new Error(re?.message);
    const { data: row, error: ae } = await supabase.from("admin_users").insert({ org_id: orgId, user_id: adminId, role_id: (role as any).id, is_active: true }).select("id").single(); if (ae || !row) throw new Error(ae?.message); adminRow = (row as any).id;
    const before = fin(); expect(adminEvents(adminId)).toBe(0);
    const r = await runFinancialIntegrityMonitor(); expect(r).toEqual({ success: true, errors: [] }); expect(fin()).toBe(before);
    const md = lastRun().metadata!; expect(md.alert).toMatchObject({ attempted: true, reachedAnyone: true, recipientCount: 1, failedCount: 0 }); expect(md.alerted_fingerprint).toBe(md.fingerprint);
    expect(adminEvents(adminId), "one alert event handed over for the admin").toBe(1);
    const payload = sql(`select payload::text from events where event_type='reconciliation_critical_finding' and aggregate_id='${adminId}' order by created_at desc limit 1`);
    expect(payload).toContain("financial_integrity_monitor"); expect(payload).toContain("criticalCount"); expect(payload).not.toMatch(/@chiuba\.test|phone/i);
    expect(monitorRuns()).toBe(2);
  });

  it("3 The unchanged critical set is NOT alerted again on the next run (no alert storm), but the run is still recorded", async () => {
    const runs0 = monitorRuns(); const ev0 = adminEvents(adminId); const r = await runFinancialIntegrityMonitor();
    expect(r.success).toBe(true); expect(monitorRuns()).toBe(runs0 + 1); expect(adminEvents(adminId)).toBe(ev0); expect(lastRun().metadata!.alert).toMatchObject({ attempted: false });
  });

  it("4 WATCHDOG: current evidence passes; a STALE success (backdated 40 hours) is a missing run and fails; a fresh run restores it; a run STARTED and never completed fails; a failed latest scheduled run fails", async () => {
    expect((await checkMonitorFreshness()).success).toBe(true);
    sql(`update reconciliation_runs set completed_at = now() - interval '40 hours' where run_type='${MONITOR_RUN_TYPE}'`);   // ops record backdated (fixture)
    const stale = await checkMonitorFreshness(); expect(stale.success).toBe(false); expect(stale.errors.join(" ")).toMatch(/MISSING/); expect(f21(), "F21 also reports it").toBe(1);
    expect((await runFinancialIntegrityMonitor()).success).toBe(true); expect((await checkMonitorFreshness()).success).toBe(true);
    const id = randomUUID();
    sql(`insert into scheduler_runs (id, job_name, status, started_at, instance_id) values ('${id}', '${MONITOR_JOB}', 'running', now() - interval '3 hours', 'test')`);
    const stuck = await checkMonitorFreshness(); expect(stuck.success).toBe(false); expect(stuck.errors.join(" ")).toMatch(/never completed/);
    sql(`update scheduler_runs set status='failed', started_at=now(), completed_at=now() where id='${id}'`);   // now the LATEST scheduled run is a failed one
    const failed = await checkMonitorFreshness(); expect(failed.success).toBe(false); expect(failed.errors.join(" ")).toMatch(/ended 'failed'/);
    sql(`insert into scheduler_runs (id, job_name, status, started_at, completed_at, instance_id) values ('${randomUUID()}', '${MONITOR_JOB}', 'completed', now() + interval '1 second', now() + interval '1 second', 'test')`);   // a newer completed run makes the latest scheduled run healthy again
    expect((await checkMonitorFreshness()).success).toBe(true);
  });

  it("5 A FAILING monitor (the report function cannot be called) is recorded as a FAILED run with the reason, fails the job, sends no alert, and leaves no 'completed' record to hide behind", async () => {
    const completed0 = Number(sql(`select count(*) from reconciliation_runs where run_type='${MONITOR_RUN_TYPE}' and status='completed'`)); const ev0 = adminEvents(adminId); const before = fin();
    const broken = { ...defaultDeps(), report: async () => { const { data, error } = await (supabase as any).rpc("financial_integrity_report_does_not_exist", {}); return { data, error: error ? { message: String(error.message) } : null }; } };
    const r = await runFinancialIntegrityMonitor(broken as never);
    expect(r.success).toBe(false); expect(lastRun().status).toBe("failed"); expect(String(lastRun().metadata!.failure)).toMatch(/monitor returned an error/);
    expect(Number(sql(`select count(*) from reconciliation_runs where run_type='${MONITOR_RUN_TYPE}' and status='completed'`))).toBe(completed0); expect(adminEvents(adminId)).toBe(ev0); expect(fin()).toBe(before);
  });

  it("7 THROUGH THE REAL SCHEDULER WRAPPER (lock, scheduler_runs record, timeout, essential-job path): the job is registered with its cron, runs under the distributed lock, leaves a completed scheduler_runs record AND a monitor run record, and changes no financial record. (This is the job body fired by the scheduler's own executor; a CRON-timed firing needs a running process and is not demonstrated here.)", async () => {
    const status = await getSchedulerStatus(); const monitor = (status as any[]).find(j => j.name === MONITOR_JOB); const dog = (status as any[]).find(j => j.name === "financial_integrity_monitor_watchdog");
    expect(monitor?.schedule).toBe("20 2 * * *"); expect(dog?.schedule).toBe("40 */6 * * *");
    const before = fin(); const runs0 = monitorRuns(); const out = await triggerJobNow(MONITOR_JOB);
    expect(out.triggered, out.message).toBe(true); expect(out.result?.success, JSON.stringify(out.result)).toBe(true);
    expect(sql(`select status from scheduler_runs where job_name='${MONITOR_JOB}' order by started_at desc limit 1`)).toBe("completed");
    expect(monitorRuns()).toBe(runs0 + 1); expect(fin()).toBe(before);
    const wd = await triggerJobNow("financial_integrity_monitor_watchdog"); expect(wd.result?.success, JSON.stringify(wd.result)).toBe(true);
  });

  it("7b REGISTRATION: starting the scheduler registers every job ONCE with the right cron and Africa/Lagos timezone; a SECOND start registers nothing more (no duplicate registration); the monitor, its watchdog and the treasury recovery job are among them; stopping clears them", () => {
    cronCalls.calls.length = 0; startScheduler(); const first = cronCalls.calls.length; startScheduler(); expect(cronCalls.calls.length, "a second start must not register again").toBe(first);
    expect(first).toBeGreaterThanOrEqual(26);
    const by = (expr: string) => cronCalls.calls.filter(c => c.expr === expr);
    expect(by("20 2 * * *").some(c => c.opts?.timezone === "Africa/Lagos")).toBe(true);        // the monitor, nightly 02:20 Lagos
    expect(by("40 */6 * * *").some(c => c.opts?.timezone === "Africa/Lagos")).toBe(true);      // the watchdog
    expect(by("*/5 * * * *").some(c => c.opts?.timezone === "Africa/Lagos")).toBe(true);       // treasury event recovery
    expect(cronCalls.calls.every(c => typeof c.opts?.timezone === "string" && c.opts.timezone.length > 0), "every job states a timezone").toBe(true);
    stopScheduler(); cronCalls.calls.length = 0; startScheduler(); expect(cronCalls.calls.length, "after a stop the jobs register again, once").toBe(first); stopScheduler();
  });

  it("6 ALERT-DELIVERY FAILURE IS RECOVERABLE: when the admin list cannot reach anyone the run says not delivered; once an admin is active again the NEXT run delivers the same alert", async () => {
    sql(`update admin_users set is_active=false where id='${adminRow}'`);
    // force a new critical fingerprint decision: the previous alert was delivered, so mark the last completed run as never alerted (an operator-visible record edit on an ops table fixture)
    sql(`update reconciliation_runs set metadata = metadata - 'alerted_fingerprint' - 'alerted_at' where run_type='${MONITOR_RUN_TYPE}' and status='completed'`);
    const ev0 = adminEvents(adminId); const bad = await runFinancialIntegrityMonitor(); expect(bad.success).toBe(false); expect(lastRun().metadata!.alert).toMatchObject({ attempted: true, reachedAnyone: false }); expect(adminEvents(adminId)).toBe(ev0);
    sql(`update admin_users set is_active=true where id='${adminRow}'`);
    const good = await runFinancialIntegrityMonitor(); expect(good.success).toBe(true); expect(lastRun().metadata!.alert).toMatchObject({ attempted: true, reachedAnyone: true }); expect(adminEvents(adminId)).toBe(ev0 + 1);
  });
});

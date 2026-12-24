import { describe, it, expect, vi, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import path from "node:path";
import os from "node:os";

// LIVE (real PostgreSQL) test of the monitoring path: the REAL scheduler entry point (triggerJobNow runs the same executeJob the cron tasks run), the
// REAL evidence functions and tables, the REAL system-event ingestion and the REAL ops-admin alert hand-off up to the events table (delivery to a
// device is a separate proof). Local disposable database only (the guard in tests/setup.live.ts refuses anything else). Run with
// ~/chiuba-tools/s1live/run_live_s1.sh. Nothing is mocked except the push/SMS/email providers (mock mode env).

const LOCAL = /^http:\/\/127\.0\.0\.1:54341/.test(process.env.SUPABASE_URL ?? "");
const d = describe.skipIf(!LOCAL);

import { triggerJobNow } from "../../src/lib/scheduler";
import { EVIDENCE_CHECK_JOB, EVIDENCE_WATCHDOG_JOB } from "../../src/lib/evidenceMonitor";
import { BOOKKEEPING_WATCH_JOB, BOOKKEEPING_ESCALATION_JOB } from "../../src/lib/bookkeepingWatch";
import { reportBookkeepingFailure } from "../../src/lib/bookkeeping";
import { testDb } from "../helpers/targetDb";

const PSQL = path.join(os.homedir(), "chiuba-tools", "pgsql", "bin", "psql.exe");
const sql = (q: string): string => execFileSync(PSQL, ["-h", "127.0.0.1", "-p", "5432", "-U", "postgres", "-d", testDb("evid_test"), "-At", "-v", "ON_ERROR_STOP=1", "-c", q], { encoding: "utf8" }).replace(/\r/g, "").trim();
const first = (q: string) => sql(q).split("\n")[0].trim();
const pageEvents = (adminId: string, job: string) => Number(sql(`select count(*) from events where event_type='scheduled_job_failure_alert' and aggregate_id='${adminId}' and payload->>'jobName'='${job}'`));
const lastRun = (job: string) => sql(`select status||'|'||coalesce(errors->>0,'') from scheduler_runs where job_name='${job}' order by started_at desc limit 1`).split("|");
const resetRuns = (...jobs: string[]) => sql(`delete from scheduler_runs where job_name in (${jobs.map(j => `'${j}'`).join(",")})`);

let admin = "";
beforeAll(() => {
  if (!LOCAL) return;
  sql("update admin_users set is_active = false");                               // scratch copy: no real admin may receive anything
  const u = first("with a as (insert into auth.users(id) values (gen_random_uuid()) returning id) insert into public.users (id, phone_number) select id, '+23480' || floor(random()*100000000)::text from a returning id");
  const org = first("select org_id from admin_users limit 1");
  sql(`insert into admin_users (org_id, user_id, is_active) values ('${org}', '${u}', true)`);
  admin = u;
});

d("evidence divergence monitoring on the real scheduler and database", () => {
  let obligation = "";
  it("CLEAN database: the check runs, is recorded completed with a duration, and nothing is paged", async () => {
    resetRuns(EVIDENCE_CHECK_JOB);
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r.triggered).toBe(true); expect(r.result).toEqual({ success: true, errors: [] });
    expect(lastRun(EVIDENCE_CHECK_JOB)[0]).toBe("completed");
    expect(Number(sql(`select duration_ms from scheduler_runs where job_name='${EVIDENCE_CHECK_JOB}' order by started_at desc limit 1`))).toBeGreaterThan(0);
    expect(pageEvents(admin, EVIDENCE_CHECK_JOB)).toBe(0);
  });

  it("SEEDED UNEXPLAINED DIVERGENCE (a write that bypassed the capture triggers): the run FAILS naming the table, and the ops admin receives the page through the real event path", async () => {
    obligation = first("select id from group_cycle_contributions where status = 'pending' and paid_at is null limit 1");
    sql(`begin; set local session_replication_role = replica; update group_cycle_contributions set paid_at = now() where id='${obligation}'; commit`);
    resetRuns(EVIDENCE_CHECK_JOB);
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r.result?.success).toBe(false);
    expect(r.result?.errors[0]).toMatch(/^DIVERGENCE run=[0-9a-f-]{36} unexplained=1 event_without_source=0 known_capture_failure=0 tables=group_cycle_contributions$/);
    expect(lastRun(EVIDENCE_CHECK_JOB)[0]).toBe("failed");
    await vi.waitFor(() => expect(pageEvents(admin, EVIDENCE_CHECK_JOB)).toBe(1), { timeout: 8000 });
    expect(sql(`select count(*) from evidence_divergence_findings where source_pk='${obligation}' and kind='unexplained_divergence'`)).not.toBe("0");
    expect(sql(`select count(*) from system_events_aggregated where event_type='scheduled_job_failed' and metadata->>'jobName'='${EVIDENCE_CHECK_JOB}'`)).not.toBe("0");
  });

  it("a second run while it persists does not page again (duplicate prevention), and the evidence log is untouched by the monitor", async () => {
    const before = sql("select count(*) from group_obligation_events");
    await triggerJobNow(EVIDENCE_CHECK_JOB);
    await new Promise(r => setTimeout(r, 500));
    expect(pageEvents(admin, EVIDENCE_CHECK_JOB)).toBe(1);
    expect(sql("select count(*) from group_obligation_events")).toBe(before);           // monitoring never writes evidence events
  });

  it("repairing the source row (again outside the triggers) makes the next check clean", async () => {
    sql(`begin; set local session_replication_role = replica; update group_cycle_contributions set paid_at = null where id='${obligation}'; commit`);
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r.result).toEqual({ success: true, errors: [] });
  });

  it("a RECORDED CAPTURE FAILURE is reported apart from unexplained divergence", async () => {
    const o = first("select id from group_cycle_contributions where status = 'pending' and transaction_id is null and id <> '" + obligation + "' limit 1");
    sql("alter table public.group_obligation_events add constraint zz_mon_fail check (event_type <> 'payment_claimed') not valid");
    const tx = first("insert into transactions (transaction_type, status, total_amount) values ('contribution','pending',1000) returning id");
    try { sql(`update group_cycle_contributions set transaction_id='${tx}' where id='${o}'`); } finally { sql("alter table public.group_obligation_events drop constraint zz_mon_fail"); }
    const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect(r.result?.success).toBe(false);
    expect(r.result?.errors[0]).toMatch(/unexplained=0 event_without_source=0 known_capture_failure=1 tables=group_cycle_contributions/);
    sql(`update group_cycle_contributions set transaction_id=null where id='${o}'`);          // an ordinary captured change restores consistency (release recorded)
    sql(`update group_cycle_contributions set transaction_id='${tx}' where id='${o}'`);
    sql(`update group_cycle_contributions set transaction_id=null where id='${o}'`);
    expect((await triggerJobNow(EVIDENCE_CHECK_JOB)).result?.success).toBe(true);
  });

  it("CHECKER EXECUTION FAILURE (the database refuses the function): reported as CHECKER_FAILED / not verified, never clean", async () => {
    sql("revoke execute on function public.run_evidence_divergence_check() from service_role");
    try {
      const r = await triggerJobNow(EVIDENCE_CHECK_JOB);
      expect(r.result?.success).toBe(false); expect(r.result?.errors[0]).toMatch(/^CHECKER_FAILED: .*NOT been verified/);
      expect(lastRun(EVIDENCE_CHECK_JOB)[0]).toBe("failed");
    } finally { sql("grant execute on function public.run_evidence_divergence_check() to service_role"); }
    expect((await triggerJobNow(EVIDENCE_CHECK_JOB)).result?.success).toBe(true);
  });

  it("OVERLAPPING EXECUTION: a run already in progress is skipped by the database lock", async () => {
    sql(`insert into scheduler_runs (job_name, status, instance_id) values ('${EVIDENCE_CHECK_JOB}', 'running', 'other-instance')`);
    try { const r = await triggerJobNow(EVIDENCE_CHECK_JOB); expect(r).toMatchObject({ triggered: false, skipped: true }); }
    finally { sql(`delete from scheduler_runs where job_name='${EVIDENCE_CHECK_JOB}' and status='running'`); }
  });

  it("MISSED EXECUTION: with no check run in 3 hours the watchdog fails and pages; after a check runs it is clean", async () => {
    resetRuns(EVIDENCE_CHECK_JOB, EVIDENCE_WATCHDOG_JOB);
    const missed = await triggerJobNow(EVIDENCE_WATCHDOG_JOB);
    expect(missed.result?.success).toBe(false); expect(missed.result?.errors[0]).toMatch(/missed execution/);
    await vi.waitFor(() => expect(pageEvents(admin, EVIDENCE_WATCHDOG_JOB)).toBe(1), { timeout: 8000 });
    await triggerJobNow(EVIDENCE_CHECK_JOB);
    expect((await triggerJobNow(EVIDENCE_WATCHDOG_JOB)).result?.success).toBe(true);
  });
});

d("bookkeeping failure alerting on the real scheduler and database", () => {
  const clear = () => { sql("delete from system_events_aggregated where event_type='bookkeeping_write_failed'"); resetRuns(BOOKKEEPING_WATCH_JOB, BOOKKEEPING_ESCALATION_JOB); sql(`delete from events where event_type='scheduled_job_failure_alert' and aggregate_id='${admin}'`); };
  const openIds = () => sql("select id from system_events_aggregated where event_type='bookkeeping_write_failed' and status='open'").split("\n").filter(Boolean);

  it("a persistent bookkeeping failure written by the real helper reaches the admin through the real event path with no error text; with NO ACTIVE ADMINISTRATOR the failed run and system event still exist and nothing is lost silently, and once an admin is active the next failure pages", async () => {
    clear();
    sql(`insert into scheduler_runs (job_name, status, started_at) values ('${BOOKKEEPING_ESCALATION_JOB}', 'completed', now() - interval '10 minutes')`);
    sql(`update admin_users set is_active = false where user_id='${admin}'`);
    reportBookkeepingFailure({ operation: "payout.completed_but_not_recorded", moneyMoved: true, next: "needs_reconciliation", entityType: "transactions", entityId: "22222222-2222-2222-2222-222222222222", transactionId: "22222222-2222-2222-2222-222222222222", detail: "SECRET-DETAIL token=abc123" });
    await vi.waitFor(() => expect(openIds()).toHaveLength(1), { timeout: 8000 });
    await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    await new Promise(r => setTimeout(r, 800));
    expect(pageEvents(admin, BOOKKEEPING_WATCH_JOB)).toBe(0);
    expect(lastRun(BOOKKEEPING_WATCH_JOB)[0]).toBe("failed");
    expect(Number(sql(`select count(*) from system_events_aggregated where event_type='scheduled_job_failed' and metadata->>'jobName'='${BOOKKEEPING_WATCH_JOB}'`))).toBeGreaterThan(0);
    sql(`update admin_users set is_active = true where user_id='${admin}'`);
    resetRuns(BOOKKEEPING_WATCH_JOB);
    await triggerJobNow(BOOKKEEPING_WATCH_JOB);
    await vi.waitFor(() => expect(pageEvents(admin, BOOKKEEPING_WATCH_JOB)).toBe(1), { timeout: 8000 });     // the throttle was not spent on the page that reached nobody
    const payload = sql(`select payload::text from events where event_type='scheduled_job_failure_alert' and aggregate_id='${admin}' and payload->>'jobName'='${BOOKKEEPING_WATCH_JOB}' limit 1`);
    expect(payload).toMatch(/BOOKKEEPING_FAILURES open=1 needs_reconciliation=1/); expect(payload).not.toMatch(/SECRET-DETAIL|token=|abc123/);
  });

  it("ACKNOWLEDGEMENT: once the event is acknowledged the watch is clean; ESCALATION: an event left open for 24h makes the escalation job fail", async () => {
    clear();
    sql(`insert into scheduler_runs (job_name, status, started_at) values ('${BOOKKEEPING_ESCALATION_JOB}', 'completed', now() - interval '10 minutes'), ('${BOOKKEEPING_WATCH_JOB}', 'completed', now() - interval '10 minutes')`);
    reportBookkeepingFailure({ operation: "missed_detection.member_counters", moneyMoved: false, next: "needs_reconciliation", entityType: "group_members", entityId: "33333333-3333-3333-3333-333333333333", detail: "x" });
    await vi.waitFor(() => expect(openIds()).toHaveLength(1), { timeout: 8000 });
    sql("update system_events_aggregated set created_at = now() - interval '26 hours' where event_type='bookkeeping_write_failed'");
    const esc = await triggerJobNow(BOOKKEEPING_ESCALATION_JOB);
    expect(esc.result?.success).toBe(false); expect(esc.result?.errors[0]).toMatch(/^UNACKNOWLEDGED_OVER_24H open=1/);
    sql("update system_events_aggregated set status='investigating' where event_type='bookkeeping_write_failed'");
    expect((await triggerJobNow(BOOKKEEPING_ESCALATION_JOB)).result?.success).toBe(true);
    resetRuns(BOOKKEEPING_WATCH_JOB);
    sql(`insert into scheduler_runs (job_name, status, started_at) values ('${BOOKKEEPING_ESCALATION_JOB}', 'completed', now() - interval '10 minutes')`);
    expect((await triggerJobNow(BOOKKEEPING_WATCH_JOB)).result?.success).toBe(true);
  });
});

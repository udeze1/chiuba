import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// How the scheduler holds, skips, reclaims and reports on its locks, through its real exported entry point (triggerJobNow runs
// the same executeJob the cron tasks run). In-memory database, mocked alerting. Nothing touches the network or any project.

const alerts = vi.hoisted(() => ({ calls: [] as Array<{ type: string; payload: any }> }));
vi.mock("../../src/lib/supabase", async () => ({ supabase: (await import("../helpers/fakeMoney")).fakeSupabase }));
vi.mock("../../src/lib/opsAlerts", () => ({ alertOpsAdmins: async (type: string, payload: any) => { alerts.calls.push({ type, payload }); } }));
vi.mock("../../src/lib/systemIntelligence", () => ({ ingestSystemEvent: async () => undefined }));

import { triggerJobNow, STALE_LOCK_MARGIN_MS } from "../../src/lib/scheduler";
import { db, fakeSupabase, resetAll } from "../helpers/fakeMoney";

const MIN = 60_000;
const ago = (ms: number) => new Date(Date.now() - ms).toISOString();
const runs = () => ((db as any).scheduler_runs ??= []) as any[];
const WATCHDOG = "reconciliation_coverage_watchdog";      // a cheap essential job: reads the run log only; timeout 2 minutes

// The scheduler throttles repeat failure pages per job (module state, by design: ops must not be spammed). Each test therefore
// runs on its own day, so one test's page cannot suppress the next test's.
const START = Date.now();
let day = 0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(START + (++day) * 24 * 60 * MIN);
  resetAll(); vi.restoreAllMocks(); alerts.calls.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => { vi.useRealTimers(); });

describe("job locking", () => {
  it("a job that is genuinely running is skipped, not run twice", async () => {
    runs().push({ id: "live", job_name: WATCHDOG, status: "running", started_at: ago(1 * MIN) });
    const r = await triggerJobNow(WATCHDOG);
    expect(r).toMatchObject({ triggered: false, skipped: true });
    expect(runs().filter(x => x.job_name === WATCHDOG)).toHaveLength(1);
  });

  it("a lock left by a crashed process (older than the job timeout plus margin) is reclaimed, recorded as failed, and the job RUNS", async () => {
    runs().push({ id: "dead", job_name: WATCHDOG, status: "running", started_at: ago(2 * MIN + STALE_LOCK_MARGIN_MS + MIN) });
    const r = await triggerJobNow(WATCHDOG);
    expect(r.triggered).toBe(true);
    const dead = runs().find(x => x.id === "dead");
    expect(dead.status).toBe("failed");
    expect(dead.errors[0]).toMatch(/Reclaimed.*presumed gone/);
    expect(runs().filter(x => x.job_name === WATCHDOG && x.id !== "dead")).toHaveLength(1);
  });

  it("only that job's stale lock is reclaimed; another job's is left alone", async () => {
    runs().push({ id: "other", job_name: "recon_ledger", status: "running", started_at: ago(5 * 60 * MIN) });
    runs().push({ id: "dead", job_name: WATCHDOG, status: "running", started_at: ago(2 * MIN + STALE_LOCK_MARGIN_MS + MIN) });
    await triggerJobNow(WATCHDOG);
    expect(runs().find(x => x.id === "other").status).toBe("running");
  });
});

describe("failure reporting", () => {
  it("an essential job that fails (a required check has no completed run) is recorded failed WITH the reason and pages the admins", async () => {
    const r = await triggerJobNow(WATCHDOG);        // no reconciliation has ever run in this database
    expect(r.result?.success).toBe(false);
    expect(r.result?.errors.join(" ")).toMatch(/Reconciliation did NOT cover/);
    const row = runs().find(x => x.job_name === WATCHDOG);
    expect(row.status).toBe("failed");
    expect(row.errors.join(" ")).toMatch(/did NOT cover.*ledger_balance/);
    expect(alerts.calls.filter(a => a.type === "scheduled_job_failure_alert" && a.payload.jobName === WATCHDOG)).toHaveLength(1);
  });

  it("an essential job that could not even take its lock pages the admins (it used to be only a log line)", async () => {
    const real = fakeSupabase.from;
    vi.spyOn(fakeSupabase, "from").mockImplementation((t: string) => {
      const b: any = real(t);
      if (t !== "scheduler_runs") return b;
      b.insert = () => { const c: any = { select: () => c, single: () => c, then: (res: any) => Promise.resolve({ data: null, error: { code: "08006", message: "connection failure" } }).then(res) }; return c; };
      return b;
    });
    const r = await triggerJobNow("recon_groups");
    expect(r.skipped).toBe(true);
    const page = alerts.calls.find(a => a.type === "scheduled_job_failure_alert" && a.payload.jobName === "recon_groups");
    expect(page).toBeTruthy();
    expect(page!.payload.errors[0]).toMatch(/did not run: could not take its lock.*connection failure/);
  });
});

describe("the watchdog proves the 30-hour rule", () => {
  const REQUIRED = ["ledger_balance", "transaction_state", "group_pool", "provider_settlement", "unbalanced_transaction", "hash_chain_integrity", "emergency_fund_debt", "mfb_mirror", "external_partner_balance", "suspense_age", "reserve_reconciliation"];
  const completed = (check: string, ageH: number) => ((db as any).reconciliation_runs ??= []).push({ id: `r-${check}`, run_type: check, status: "completed", started_at: ago(ageH * 60 * MIN), metadata: { checks_run: [check] } });

  it("all 11 checks completed within 30 hours -> the watchdog job succeeds and does not page", async () => {
    for (const c of REQUIRED) completed(c, 12);
    const r = await triggerJobNow(WATCHDOG);
    expect(r.result?.success).toBe(true);
    expect(alerts.calls).toHaveLength(0);
  });

  it("ONE check last completed 31 hours ago -> the job fails, names exactly that check, and pages", async () => {
    for (const c of REQUIRED) completed(c, c === "mfb_mirror" ? 31 : 12);
    const r = await triggerJobNow(WATCHDOG);
    expect(r.result?.success).toBe(false);
    expect(r.result?.errors.join(" ")).toContain("mfb_mirror");
    expect(r.result?.errors.join(" ")).not.toContain("ledger_balance");
    expect(alerts.calls.some(a => a.type === "scheduled_job_failure_alert")).toBe(true);
  });

  it("a check that only ever FAILED is not covered", async () => {
    for (const c of REQUIRED) completed(c, 2);
    (db as any).reconciliation_runs.find((r: any) => r.run_type === "suspense_age").status = "failed";
    const r = await triggerJobNow(WATCHDOG);
    expect(r.result?.success).toBe(false);
    expect(r.result?.errors.join(" ")).toContain("suspense_age");
  });
});

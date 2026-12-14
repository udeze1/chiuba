import { describe, it, expect } from "vitest";
import { shouldAlertJobFailure, ESSENTIAL_JOBS, JOB_ALERT_WINDOW_MS } from "../../src/lib/jobAlerting";
import { EVENT_REGISTRY } from "../../src/lib/eventRegistry";
import { NOTIFICATION_TEMPLATES } from "../../src/lib/notificationTemplates";
import { mapEventToNotification } from "../../src/lib/notificationEventMapping";

describe("job failure paging", () => {
  it("only money-critical jobs page", () => {
    const m = new Map<string, number>();
    expect(shouldAlertJobFailure("recon_ledger", 1_000, m)).toBe(true);
    expect(shouldAlertJobFailure("birthday_tracking", 1_000, m)).toBe(false);
    expect(ESSENTIAL_JOBS.has("ledger_invariants")).toBe(true);
    expect(ESSENTIAL_JOBS.has("audit_fallback_replay")).toBe(true);   // Stage 3: a failing audit replay must page
  });
  it("pages once per window, then again after it", () => {
    const m = new Map<string, number>();
    expect(shouldAlertJobFailure("treasury_snapshot", 0, m)).toBe(true);
    expect(shouldAlertJobFailure("treasury_snapshot", 60_000, m)).toBe(false);
    expect(shouldAlertJobFailure("treasury_snapshot", JOB_ALERT_WINDOW_MS - 1, m)).toBe(false);
    expect(shouldAlertJobFailure("treasury_snapshot", JOB_ALERT_WINDOW_MS + 1, m)).toBe(true);
  });
  it("each job has its own window", () => {
    const m = new Map<string, number>();
    expect(shouldAlertJobFailure("treasury_snapshot", 0, m)).toBe(true);
    expect(shouldAlertJobFailure("ledger_invariants", 1, m)).toBe(true);
  });
});

describe("RT-09 is wired through the notification pipeline", () => {
  it("is registered as a non-internal critical alert with a template", () => {
    expect(EVENT_REGISTRY["RT-09"]).toMatchObject({ isInternal: false, priority: "critical" });
    expect(NOTIFICATION_TEMPLATES["RT-09"].variables).toEqual(["job_name"]);
  });
  it("maps the alert event to RT-09 for the admin it is addressed to", async () => {
    const mapped = await mapEventToNotification({ event_type: "scheduled_job_failure_alert", aggregate_id: "admin-1", payload: { jobName: "reconciliation_run" } } as never);
    expect(mapped).toMatchObject({ userId: "admin-1", canonicalEventId: "RT-09", templateVariables: { job_name: "reconciliation_run" } });
  });
});

import { writeAuditLog } from "./compliance";

// W44: a fraud-detection step that FAILS must leave a durable trace and reach the existing operations alert; a console line is not monitoring.
// DURABLE: one audit row per failure (action "fraud_detection_failed"; customer id + stage + a short error text, no name, no evidence, no amounts). If the audit write itself fails, the console line is the last resort and
// the alert still goes out. ALERT: the EXISTING operations alert (the same one STR generation failure uses), throttled to one per stage per window so an outage is one page, not one per transaction; the page carries
// no customer identifier; a page that reaches nobody does not start the quiet window and is itself audited. WHO is paged is the existing active-admin list: naming the accountable recipient and escalation is a founder decision (A-register), not made here, and delivery is NOT verified.
export const DETECTOR_ALERT_WINDOW_MS = 15 * 60_000;
const lastAlert = new Map<string, number>();
const suppressed = new Map<string, number>();

// loaded once and shared, so concurrent failures (the detectors run in parallel) all use the same module instance
// A load that FAILED is never cached: a rejected import kept forever would make every later page fail until restart.
export function memoiseUnlessRejected<T>(load: () => Promise<T>): () => Promise<T> {
  let cached: Promise<T> | undefined;
  return () => { if (!cached) cached = load().catch(e => { cached = undefined; throw e; }); return cached; };
}
const loadOpsAlerts = memoiseUnlessRejected(() => import("./opsAlerts"));

export function detectorAlertDue(stage: string, now: number = Date.now()): boolean {
  const last = lastAlert.get(stage);
  if (last !== undefined && now - last < DETECTOR_ALERT_WINDOW_MS) { suppressed.set(stage, (suppressed.get(stage) ?? 0) + 1); return false; }
  lastAlert.set(stage, now); return true;
}
export function resetDetectorFailureState(): void { lastAlert.clear(); suppressed.clear(); }

export async function recordDetectorFailure(stage: string, userId: string | null, err: unknown, now: number = Date.now()): Promise<void> {
  const message = (err instanceof Error ? err.message : String(err)).slice(0, 200);
  console.error(`[FRAUD] ${stage} failed:`, { userId, error: message });
  try {
    await writeAuditLog({ action: "fraud_detection_failed", userId: userId ?? undefined, entityId: userId ?? undefined, entityType: userId ? "user" : undefined, metadata: { stage, error: message } });
  } catch (auditErr) { console.error(`[FRAUD] ${stage}: the failure could not be written to the audit trail:`, (auditErr as Error).message); }
  try {
    if (!detectorAlertDue(stage, now)) return;
    const missed = suppressed.get(stage) ?? 0; suppressed.set(stage, 0);
    const { alertOpsAdmins } = await loadOpsAlerts();
    const sent = await alertOpsAdmins("scheduled_job_failure_alert", { jobName: `fraud:${stage}`, errors: [missed > 0 ? `failed (${missed} more since the last page)` : "failed"] });
    if (sent && sent.reachedAnyone === false) {
      // W45: a page that reached NOBODY must not start the quiet window: forget it so the next failure tries again, restore the missed count, and leave a durable trace that the page was not delivered.
      lastAlert.delete(stage); suppressed.set(stage, (suppressed.get(stage) ?? 0) + missed);
      await writeAuditLog({ action: "fraud_detection_alert_undelivered", userId: userId ?? undefined, entityId: userId ?? undefined, entityType: userId ? "user" : undefined, metadata: { stage } }).catch(e => console.error(`[FRAUD] ${stage}: undelivered-page audit failed:`, (e as Error).message));
    }
  } catch (alertErr) { console.error(`[FRAUD] ${stage}: the operations alert could not be sent:`, (alertErr as Error).message); }
}

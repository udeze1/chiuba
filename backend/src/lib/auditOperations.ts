import { supabase } from "./supabase";
import { recordAudit } from "./audit";
import { ingestSystemEvent } from "./systemIntelligence";

// ── Missing-outcome detection (scheduled) and audit-failure alerting ──────────────────────────────────────────────────────────────────────────────────
// A payment attempt is recorded BEFORE the money step and its outcome AFTER. This job asks the database (detect_audit_discrepancies, a plain query) which attempts are older than the grace period and still
// have no outcome record, and which "unknown / pending" outcomes are still unsettled long after. It records ONE finding per underlying audit record (the same unresolved attempt never raises a second
// alert), raises an operational alert for NEW findings only, and closes a finding by itself if the outcome turns up late. An absent outcome is NOT treated as a failed payment: the finding carries the linked
// transaction's real status and waits for a person (or the settlement job) to establish the truth.
export const OUTCOME_GRACE_MINUTES = Number(process.env.AUDIT_OUTCOME_GRACE_MINUTES ?? 15);          // a younger attempt is simply in flight
export const UNKNOWN_GRACE_MINUTES = Number(process.env.AUDIT_UNKNOWN_GRACE_MINUTES ?? 120);

export type DetectorResult = { newAttemptsWithoutOutcome: string[]; newUnknownOutcomes: string[]; inFlight: number; closedLate: number };

export async function detectAuditDiscrepancies(): Promise<DetectorResult> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (supabase as any).rpc("detect_audit_discrepancies", { p_grace: `${OUTCOME_GRACE_MINUTES} minutes`, p_unknown_grace: `${UNKNOWN_GRACE_MINUTES} minutes` });
  if (error) throw new Error(error.message);
  const d = data as { new_attempts_without_outcome: string[]; new_unknown_outcomes: string[]; in_flight_not_recorded: number; closed_late: number };
  return { newAttemptsWithoutOutcome: d.new_attempts_without_outcome ?? [], newUnknownOutcomes: d.new_unknown_outcomes ?? [], inFlight: d.in_flight_not_recorded ?? 0, closedLate: d.closed_late ?? 0 };
}

export async function runAuditOutcomeCheck(): Promise<{ success: boolean; errors: string[] }> {
  try {
    const r = await detectAuditDiscrepancies();
    const fresh = r.newAttemptsWithoutOutcome.length + r.newUnknownOutcomes.length;
    // one alert for the NEW findings of this run (previously known findings are not re-alerted)
    if (fresh > 0) {
      await ingestSystemEvent({ event_type: "audit_discrepancy_detected", source_layer: 19, source_table: "audit_discrepancies", entity_type: "audit", severity: r.newUnknownOutcomes.length > 0 ? "high" : "medium",
        metadata: { newAttemptsWithoutOutcome: r.newAttemptsWithoutOutcome.length, newUnknownOutcomes: r.newUnknownOutcomes.length } }).catch(err => console.error("[AUDIT_OPS] alert failed:", (err as Error).message));
    }
    await recordAudit({ action: "audit_outcome_check_run", outcome: "succeeded", entityType: "job", metadata: { fresh, inFlight: r.inFlight, closedLate: r.closedLate } });
    return { success: true, errors: [] };
  } catch (e) {
    await recordAudit({ action: "audit_outcome_check_run", outcome: "failed", entityType: "job", reason: (e as Error).message.slice(0, 200) });
    return { success: false, errors: [(e as Error).message] };
  }
}

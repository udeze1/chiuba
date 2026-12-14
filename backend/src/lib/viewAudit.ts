import { newAuditKey, auditViewRecord, pageAuditFailure, auditPageAccepted } from "./auditReliable";

// FG-15 (founder decision, 8 December 2026): reports and AML cases are shown ONLY when the view is in the audit table. Flag views may still be given when the record could be kept in the fallback,
// with an alert and a plain warning to the operator; if it can be kept nowhere, OR the alert reaches no operator, they are refused too (outcome "lost"). An unrecorded view is never reported as audited.
export type ViewRecord = "recorded" | "fallback" | "lost";
export const NOT_AUDITED_WARNING = "This view was NOT recorded in the audit log. The failure has been kept and the team alerted.";
export const VIEW_REFUSED = { error: "This record can't be shown because the view can't be logged right now. If this is urgent, phone the operations lead and follow the audit outage steps.", code: "AUDIT_UNAVAILABLE" };

export async function recordSensitiveView(p: { actorId: string; actionType: string; targetEntityType: string; targetEntityId?: string; metadata?: Record<string, unknown> }): Promise<ViewRecord> {
  const key = newAuditKey();
  const outcome = await auditViewRecord({ key: key, ...p });
  if (outcome === "recorded") return outcome;
  pageAuditFailure("view_not_recorded", { actionType: p.actionType, key });
  if (outcome === "fallback" && !(await auditPageAccepted("view_not_recorded"))) return "lost";
  return outcome;
}

export const flagViewAudit = (v: ViewRecord) => (v === "recorded" ? { auditRecorded: true } : { auditRecorded: false, auditWarning: NOT_AUDITED_WARNING });

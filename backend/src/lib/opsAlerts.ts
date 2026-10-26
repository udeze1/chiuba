import { supabase } from "./supabase";
import { emitEvent } from "./events";

// ── Reconciliation & Treasury Human Alert Path — pre-AI critical-gap Task 1 ──
// (docs/AI_OPERATIONAL_LAYER_PRE_AI_TASKS.md)
//
// Before this: a critical reconciliation finding reached only console.error
// + an ingestSystemEvent() call into system_events_aggregated (Layer 20) —
// confirmed nothing downstream of that ever reached a human. Treasury's
// stressed/critical liquidity branch had no ingestSystemEvent() call at all.
//
// This deliberately does NOT create a second notification/alerting system —
// it fans out through the exact same real infrastructure every other
// notification in this codebase already uses: emitEvent() -> the `events`
// table -> eventProcessor.ts (already the single, generic consumption point
// for that whole table) -> notificationEventMapping.ts -> the Decision
// Engine -> notificationQueue.ts's real retry/escalation/dead-letter
// machinery -> notificationProviders.ts's real channel dispatch. The one new
// piece is WHO receives it: broadcasts.ts already proved the right pattern
// for "one event, many recipients" — call emitEvent() once per recipient,
// each with that recipient's own aggregateId — this does exactly that,
// against every active admin_users row instead of every active user.
//
// Two new Critical-priority canonical events carry this: RT-07
// (reconciliation_critical_finding) and RT-08 (treasury_liquidity_critical)
// — see eventRegistry.ts. Critical tier already gets the full push -> sms ->
// whatsapp escalation ladder with quiet-hours bypass (notificationTypes.ts's
// PRIORITY_TIER_DEFAULTS) — no new delivery logic needed for that either.
//
// Deliberately NOT built on the dormant MM-21 ("Disputed transaction
// (reconciliation)") event — MM-21 is classified isInternal:true in the
// registry, and the Decision Engine hard-throws if an Internal event is
// ever routed toward real delivery (Section 9, Rule 1) — repurposing it
// would mean weakening that real safety rule, not reusing the architecture
// correctly. Notably, the registry already had RT-03 ("Reconciliation
// critical mismatch") and RT-05 ("Treasury liquidity critical/stressed") as
// pre-existing Internal entries with near-identical meaning — also
// deliberately left untouched, same reasoning (see eventRegistry.ts's own
// comment there for the full explanation). RT-07/RT-08 are fresh, new,
// non-Internal canonical events instead, added the same way every other
// canonical event in this registry was added (see eventRegistry.ts's own
// REGISTERED_COUNT comment).

// "ai_finding_critical" added for AI Operational Layer V1, Phase 2 — the
// AI layer's own critical-severity finding alert reuses this exact same
// fan-out path, not a second one (see aiEscalation.ts).
export type OpsAlertEventType = "reconciliation_critical_finding" | "treasury_liquidity_critical" | "ai_finding_critical" | "scheduled_job_failure_alert";

// Returns how many admins the alert was handed to, how many hand-offs failed, and whether it reached anybody. An alert that
// reaches NOBODY (no active admin, or the admin list could not be read) is logged as an error that says so: the caller's
// "alert sent" must never rest on an alert that went nowhere. This hands the event to the notification pipeline; delivery to a
// device is proven separately (scripts/verify_admin_alert_delivery.ts reads notification_deliveries).
export async function alertOpsAdmins(
  eventType: OpsAlertEventType,
  payload: Record<string, unknown>
): Promise<{ recipientCount: number; failedCount: number; reachedAnyone: boolean }> {
  const { data: admins, error } = await supabase.from("admin_users").select("user_id").eq("is_active", true);
  if (error) {
    console.error(`[OPS_ALERTS] ${eventType} NOT SENT: could not resolve the active admins (${error.message})`);
    return { recipientCount: 0, failedCount: 0, reachedAnyone: false };
  }

  const targetUserIds = (admins ?? []).map(a => a.user_id);
  if (targetUserIds.length === 0) {
    console.error(`[OPS_ALERTS] ${eventType} NOT SENT: there is no active admin to receive it`);
    return { recipientCount: 0, failedCount: 0, reachedAnyone: false };
  }

  let failedCount = 0;
  for (const userId of targetUserIds) {
    await emitEvent({
      eventType,
      aggregateId: userId,
      aggregateType: "user",
      payload,
      source: "system_ops_alert",
    }).catch(err => { failedCount++; console.error(`[OPS_ALERTS] emitEvent(${eventType}) failed for admin ${userId}:`, (err as Error).message); });
  }

  const reachedAnyone = failedCount < targetUserIds.length;
  if (!reachedAnyone) console.error(`[OPS_ALERTS] ${eventType} NOT SENT: handing it to all ${targetUserIds.length} admin(s) failed`);
  return { recipientCount: targetUserIds.length, failedCount, reachedAnyone };
}

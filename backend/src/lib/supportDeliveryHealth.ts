import { supabase } from "./supabase";
import { emitEvent } from "./events";
import { ingestSystemEvent } from "./systemIntelligence";

// ── Support delivery health ───────────────────────────────────────────────────
// Before this, a support reply could be written, its notification could fail
// every channel (or sit queued forever, or its event never be processed), and
// nothing anywhere surfaced it — the only trace was a row in
// notification_deliveries / notifications that nobody reads.
//
// This deliberately does NOT add a monitoring platform or a new alert channel.
// It reuses the existing observer path: ingestSystemEvent() ->
// system_events_aggregated (Layer 20), the same table the ops System
// Intelligence view already reads, with an "open" status until an operator
// resolves it. Every alert is de-duplicated by (event_type, entity_id), so a
// stuck notification raises exactly one open alert, not one per 15-minute run.

const SUPPORT_TEMPLATES = ["SC-01", "SC-02", "SC-04", "SC-05", "SC-09"];
const SOURCE_LAYER = 17;

const LOOKBACK_MS        = 48 * 60 * 60 * 1000;
const UNDELIVERED_AFTER  = 30 * 60 * 1000;      // reply notification with no successful channel after 30 min
const QUEUED_STUCK_AFTER = 60 * 60 * 1000;      // still 'queued' after an hour (covers SC-09)
const EVENT_STUCK_AFTER  = 15 * 60 * 1000;      // support event unprocessed after 15 min

async function raiseOnce(args: {
  eventType: string;
  entityType: string;
  entityId: string;
  severity: "medium" | "high";
  metadata: Record<string, unknown>;
}): Promise<boolean> {
  const { data: existing } = await supabase
    .from("system_events_aggregated")
    .select("id")
    .eq("event_type", args.eventType)
    .eq("entity_id", args.entityId)
    .eq("status", "open")
    .limit(1)
    .maybeSingle();
  if (existing) return false;

  await ingestSystemEvent({
    event_type:   args.eventType,
    source_layer: SOURCE_LAYER,
    source_table: "notifications",
    entity_type:  args.entityType,
    entity_id:    args.entityId,
    severity:     args.severity,
    metadata:     args.metadata,
  });
  return true;
}

export async function runSupportDeliveryHealthCheck(): Promise<{
  success: boolean; raised: number; errors: string[];
}> {
  const errors: string[] = [];
  let raised = 0;
  const now = Date.now();
  const since = new Date(now - LOOKBACK_MS).toISOString();

  try {
    // A + B: support notifications that never reached the customer / never left the queue.
    const { data: notifs, error } = await supabase
      .from("notifications")
      .select("id, user_id, template_id, status, created_at")
      .in("template_id", SUPPORT_TEMPLATES)
      .gte("created_at", since)
      .lte("created_at", new Date(now - UNDELIVERED_AFTER).toISOString())
      .limit(500);
    if (error) throw error;

    const ids = (notifs ?? []).map(n => n.id);
    const deliveries = ids.length
      ? (await supabase.from("notification_deliveries").select("notification_id, status").in("notification_id", ids)).data ?? []
      : [];
    const succeeded = new Set(
      deliveries.filter(d => ["sent", "delivered", "opened"].includes(d.status ?? "")).map(d => d.notification_id),
    );

    for (const n of notifs ?? []) {
      const ageMs = now - new Date(n.created_at!).getTime();

      if (n.status === "queued" && ageMs >= QUEUED_STUCK_AFTER) {
        if (await raiseOnce({
          eventType: "support_notification_stuck_queued", entityType: "notification", entityId: n.id, severity: "medium",
          metadata: { templateId: n.template_id, userId: n.user_id, ageMinutes: Math.round(ageMs / 60000) },
        })) raised++;
        continue;
      }

      if (!succeeded.has(n.id) && n.status !== "queued") {
        if (await raiseOnce({
          eventType: "support_notification_undelivered", entityType: "notification", entityId: n.id, severity: "high",
          metadata: { templateId: n.template_id, userId: n.user_id, notificationStatus: n.status, ageMinutes: Math.round(ageMs / 60000) },
        })) raised++;
      }
    }

    // C: support events that were written but never processed into a notification.
    const { data: stuckEvents, error: evErr } = await supabase
      .from("events")
      .select("id, event_type, aggregate_id, status, created_at")
      .like("event_type", "support_%")
      .neq("status", "processed")
      .gte("created_at", since)
      .lte("created_at", new Date(now - EVENT_STUCK_AFTER).toISOString())
      .limit(200);
    if (evErr) throw evErr;

    for (const e of stuckEvents ?? []) {
      if (await raiseOnce({
        eventType: "support_event_unprocessed", entityType: "event", entityId: e.id, severity: "high",
        metadata: { supportEventType: e.event_type, userId: e.aggregate_id, eventStatus: e.status },
      })) raised++;
    }
  } catch (err) {
    errors.push((err as Error).message);
  }

  return { success: errors.length === 0, raised, errors };
}

// Wraps emitEvent() for the support routes: the ticket/message row is already
// committed by the time the event is emitted, so a failed emit must neither
// turn a successful write into a 500 for the caller nor vanish silently — it is
// logged and raised as an open alert instead.
export async function emitSupportEventSafely(params: Parameters<typeof emitEvent>[0]) {
  try {
    return await emitEvent(params);
  } catch (err) {
    const message = (err as Error).message;
    console.error(`[SUPPORT] emitEvent(${params.eventType}) failed after the write committed:`, message);
    await ingestSystemEvent({
      event_type:   "support_event_emit_failed",
      source_layer: SOURCE_LAYER,
      source_table: "events",
      entity_type:  "user",
      entity_id:    params.aggregateId,
      severity:     "high",
      metadata:     { supportEventType: params.eventType, error: message, payload: params.payload ?? null },
    }).catch(alertErr => console.error("[SUPPORT] could not record emit-failure alert:", (alertErr as Error).message));
    return null;
  }
}

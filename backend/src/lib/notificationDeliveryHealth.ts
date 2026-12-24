import { supabase } from "./supabase";
import { ingestSystemEvent } from "./systemIntelligence";

// ── Money-notification delivery health ──────────────────────────────────────
//
// Support notifications already raise an ops alert when they never reach the
// customer (supportDeliveryHealth.ts). Money notifications — a deposit, a
// transfer, a withdrawal, a contribution, a payout — are at least as
// important, but when every channel failed the queue just closed the
// notification out as "completed" and nothing anywhere said so.
//
// Same observer architecture, deliberately no new alert system:
// ingestSystemEvent() -> system_events_aggregated (what the ops System Health
// page reads), one open alert per entity until an operator resolves it.
//
// Noise control — three levels, matching how the queue already behaves:
//   transient failure  -> the queue retries; nothing is raised
//   permanent failure  -> every channel exhausted or expired: one "medium"
//                         alert for that notification (raised at the moment
//                         it happens by the queue, and re-checked here for the
//                         cases the queue never got to: worker down, stuck)
//   systemic failure   -> SPIKE_THRESHOLD such alerts in the last hour: one
//                         "high" alert for the whole money-notification path
//
// Only High/Critical tiers are checked: Normal/Low tiers have an in-app
// delivery that succeeds without any provider, so the user can always see
// them in the inbox. (Critical dead-letters are already surfaced by the queue
// itself, so they are not double-reported here.)

export const MONEY_NOTIFICATION_CATEGORIES = [
  "transaction_alerts", "payouts", "group_contributions", "low_balance", "receipts",
];

export function isMoneyNotificationCategory(category: string | null | undefined): boolean {
  return !!category && MONEY_NOTIFICATION_CATEGORIES.includes(category);
}

const SOURCE_LAYER = 14;                       // Notification layer, same as the queue's dead-letter signal
const LOOKBACK_MS = 48 * 60 * 60 * 1000;
const UNDELIVERED_AFTER_MS = 30 * 60 * 1000;   // no successful channel 30 min after creation
// system_events_aggregated.entity_id is a uuid, so pipeline-wide alerts (not tied
// to one row) use a fixed, recognisable uuid as their dedupe key.
export const MONEY_PIPELINE_ENTITY_ID = "00000000-0000-4000-8000-0000000000a1";
export const SPIKE_THRESHOLD = 5;              // distinct undelivered money notifications within the spike window
const SPIKE_WINDOW_MS = 60 * 60 * 1000;
const SUCCESS_STATUSES = ["sent", "delivered", "opened", "clicked"];
export const HEALTH_PAGE_SIZE = 1000;
export const HEALTH_MAX_EXAMINED = 20_000;            // the bound on one run's scan; exceeding it fails the run rather than hiding the rest
export let lastRunExamined = 0;                          // how many notifications the last run actually examined (visible to the dashboard check)

export async function raiseOnce(args: {
  eventType: string;
  sourceLayer?: number;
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
    source_layer: args.sourceLayer ?? SOURCE_LAYER,
    source_table: "notifications",
    entity_type:  args.entityType,
    entity_id:    args.entityId,
    severity:     args.severity,
    metadata:     args.metadata,
  });
  return true;
}

// Called by the queue at the moment a money notification runs out of channels.
export async function reportUndeliveredMoneyNotification(args: {
  notificationId: string;
  category: string;
  eventType: string;
  priority: string;
  reason: string;
}): Promise<void> {
  try {
    await raiseOnce({
      eventType: "money_notification_undelivered",
      entityType: "notification",
      entityId: args.notificationId,
      severity: "medium",
      metadata: { category: args.category, canonicalEventId: args.eventType, priority: args.priority, reason: args.reason },
    });
  } catch (err) {
    console.error("[NOTIFICATION_HEALTH] failed to raise money_notification_undelivered:", (err as Error).message);
  }
}

export async function runMoneyNotificationHealthCheck(): Promise<{
  success: boolean; raised: number; errors: string[];
}> {
  const errors: string[] = [];
  let raised = 0;
  const now = Date.now();

  try {
    // R-3 (fixed 2026-11-11): the window used to be read as ONE unordered page of 500 rows and only THEN were delivered notifications discarded, so on a busy system the
    // stuck ones were usually not among the 500 read and a healthy result was reported without measuring them. Now the WHOLE window is read in deterministic keyset pages
    // (created_at, id), each page is judged, and if the bounded scan cannot cover the window the run FAILS ("not fully measured") instead of reporting healthy.
    let after: { created_at: string; id: string } | null = null;
    let examined = 0; let complete = false;
    const lookbackIso = new Date(now - LOOKBACK_MS).toISOString();
    const cutoffIso = new Date(now - UNDELIVERED_AFTER_MS).toISOString();
    while (examined < HEALTH_MAX_EXAMINED) {
      let q = supabase
        .from("notifications")
        .select("id, event_type, category, priority, status, created_at")
        .in("category", MONEY_NOTIFICATION_CATEGORIES)
        .in("priority", ["high", "critical"])
        .gte("created_at", lookbackIso)
        .lte("created_at", cutoffIso)
        .order("created_at", { ascending: true })
        .order("id", { ascending: true })
        .limit(HEALTH_PAGE_SIZE);
      if (after) q = q.or(`created_at.gt.${after.created_at},and(created_at.eq.${after.created_at},id.gt.${after.id})`);
      const { data: notifs, error } = await q;
      if (error) throw error;
      const page = notifs ?? [];
      examined += page.length;

      const ids = page.map(n => n.id);
      const deliveries: Array<{ notification_id: string; status: string | null; failed_reason: string | null }> = [];
      for (let i = 0; i < ids.length; i += 200) {
        const { data: d, error: dErr } = await supabase.from("notification_deliveries").select("notification_id, status, failed_reason").in("notification_id", ids.slice(i, i + 200));
        if (dErr) throw dErr;
        deliveries.push(...((d ?? []) as typeof deliveries));
      }
      const succeeded = new Set(deliveries.filter(d => SUCCESS_STATUSES.includes(d.status ?? "")).map(d => d.notification_id));
      const lastReason = new Map<string, string>();
      for (const d of deliveries) if (d.failed_reason) lastReason.set(d.notification_id, d.failed_reason);

      for (const n of page) {
        if (succeeded.has(n.id)) continue;
        // Critical dead-letters were already raised by the queue.
        if (n.status === "dead_letter") continue;
        const stillQueued = n.status === "queued" || n.status === "generated";
        const did = await raiseOnce({
          eventType: "money_notification_undelivered",
          entityType: "notification",
          entityId: n.id,
          severity: "medium",
          metadata: {
            category: n.category, canonicalEventId: n.event_type, priority: n.priority, status: n.status,
            reason: stillQueued ? "no successful delivery and still queued after 30 minutes" : (lastReason.get(n.id) ?? "no channel delivered it"),
          },
        });
        if (did) raised++;
      }

      if (page.length < HEALTH_PAGE_SIZE) { complete = true; break; }
      const last = page[page.length - 1]; after = { created_at: last.created_at as string, id: last.id as string };
    }
    if (!complete) errors.push(`the money-notification health check could NOT examine the whole 48-hour window (stopped after ${examined} notifications, cap ${HEALTH_MAX_EXAMINED}); it is not reporting healthy for what it did not measure`);
    lastRunExamined = examined;

    // Systemic: many distinct undelivered money notifications in the last hour.
    const { count } = await supabase
      .from("system_events_aggregated")
      .select("id", { count: "exact", head: true })
      .eq("event_type", "money_notification_undelivered")
      .gte("created_at", new Date(now - SPIKE_WINDOW_MS).toISOString());
    if ((count ?? 0) >= SPIKE_THRESHOLD) {
      const did = await raiseOnce({
        eventType: "money_notification_failure_spike",
        entityType: "notification_pipeline",
        entityId: MONEY_PIPELINE_ENTITY_ID,
        severity: "high",
        metadata: { undeliveredInLastHour: count, threshold: SPIKE_THRESHOLD, hint: "Check push/SMS provider status and the notification worker." },
      });
      if (did) raised++;
    }
  } catch (err) {
    errors.push((err as Error).message);
  }

  return { success: errors.length === 0, raised, errors };
}

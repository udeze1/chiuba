import { supabase } from "./supabase";
import { mapEventToNotification } from "./notificationEventMapping";
import { generateNotification } from "./notificationDecisionEngine";
import { ingestSystemEvent } from "./systemIntelligence";

// Processes pending events in batches — advances them from pending → processed.
// Called from the admin endpoint or a scheduled job.
//
// Notification fan-out (2026-07-09): wired via notificationEventMapping.ts —
// after an event is confirmed processed, it's checked against a mapping of
// raw event_type → canonical Registry ID. A match calls
// generateNotification(); no match is a safe no-op (most of the 131 registry
// events aren't emitted by any code path yet — only "LIVE"-tier ones are;
// unmapped event types just don't produce a notification today, which is the
// correct behavior, not a bug). A notification failure is logged loudly but
// never fails the event processing itself — the audit record (the event) is
// the primary concern; the notification is a downstream consequence of it,
// same principle events.ts already applies to its own audit-write failures.
//
// The events table has Realtime enabled, so any INSERT is already broadcast to
// frontend subscribers via supabase.channel().on('postgres_changes', ...).
// This processor handles the backend consumption side only.

export async function processPendingEvents(limit = 100): Promise<{
  processed:            number;
  failed:               number;
  skipped:              number;
  notificationsGenerated: number;
  notificationsSuppressed: number;
}> {
  const { data: pending, error } = await supabase
    .from("events")
    .select("id, event_type, aggregate_id, aggregate_type, payload, amount, transaction_id, initiated_by, created_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) {
    console.error("[EVENT_PROCESSOR] Failed to fetch pending events:", error.message);
    return { processed: 0, failed: 0, skipped: 0, notificationsGenerated: 0, notificationsSuppressed: 0 };
  }

  if (!pending || pending.length === 0) {
    return { processed: 0, failed: 0, skipped: 0, notificationsGenerated: 0, notificationsSuppressed: 0 };
  }

  const ids = pending.map(e => e.id);
  const now = new Date().toISOString();

  // Batch update — all or nothing per batch, not per event
  const { data: updated, error: updateError } = await supabase
    .from("events")
    .update({ status: "processed", processed_at: now } as never)
    .in("id", ids)
    .eq("status", "pending")
    .select("id");

  if (updateError) {
    console.error("[EVENT_PROCESSOR] Batch update failed:", updateError.message);
    ingestSystemEvent({
      event_type:   "event_processing_batch_failed",
      source_layer: 14,
      source_table: "events",
      severity:     "high",
      metadata:     { error: updateError.message, batchSize: pending.length },
    }).catch(err => console.error("[SYSTEM_INTELLIGENCE] event_processing_batch_failed failed:", (err as Error).message));
    return { processed: 0, failed: pending.length, skipped: 0, notificationsGenerated: 0, notificationsSuppressed: 0 };
  }

  const updatedIds = new Set((updated ?? []).map((e) => e.id));
  const processed = updatedIds.size;
  // Some events may have been concurrently processed by another instance — count as skipped
  const skipped   = pending.length - processed;

  if (processed > 0) {
    console.log(`[EVENT_PROCESSOR] Processed ${processed} events${skipped > 0 ? ` (${skipped} skipped — already processed)` : ""}`);
  }

  // ── Notification fan-out — only for events this call actually advanced ──
  let notificationsGenerated = 0;
  let notificationsSuppressed = 0;

  for (const event of pending) {
    if (!updatedIds.has(event.id)) continue; // skip events another instance already claimed

    try {
      const mapped = await mapEventToNotification(event);
      if (!mapped) continue; // no mapping for this event_type yet — safe no-op

      const result = await generateNotification({
        userId: mapped.userId,
        canonicalEventId: mapped.canonicalEventId,
        sourceEventId: event.id,
        templateVariables: mapped.templateVariables,
      });

      if (result.outcome === "generated") notificationsGenerated++;
      else if (result.outcome === "suppressed") notificationsSuppressed++;
      // "duplicate" is also a safe, expected outcome — idempotent no-op.
    } catch (notifyError) {
      // Never let a notification failure undo or block event processing —
      // the event is already durably recorded; this is a downstream miss,
      // logged loudly for investigation, not a processing failure.
      console.error(
        `[EVENT_PROCESSOR] Notification generation failed for event ${event.id} (${event.event_type}):`,
        (notifyError as Error).message
      );
    }
  }

  return { processed, failed: 0, skipped, notificationsGenerated, notificationsSuppressed };
}

// Returns the count of events that have been pending longer than the given threshold.
// Used by Layer 20 (Observability) to detect processing backlogs.
export async function getPendingEventCount(olderThanMinutes = 5): Promise<number> {
  const threshold = new Date(Date.now() - olderThanMinutes * 60 * 1000).toISOString();

  const { count, error } = await supabase
    .from("events")
    .select("id", { count: "exact", head: true })
    .eq("status", "pending")
    .lt("created_at", threshold);

  if (error) {
    console.error("[EVENT_PROCESSOR] getPendingEventCount failed:", error.message);
    return -1;
  }

  return count ?? 0;
}

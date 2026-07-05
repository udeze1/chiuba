import { supabase } from "./supabase";

// Processes pending events in batches — advances them from pending → processed.
// Called from the admin endpoint or a scheduled job.
//
// Current behavior: mark processed immediately after insertion.
// Phase 2: fan-out to notification service, analytics queue, Supabase Realtime push.
//
// The events table has Realtime enabled, so any INSERT is already broadcast to
// frontend subscribers via supabase.channel().on('postgres_changes', ...).
// This processor handles the backend consumption side only.

export async function processPendingEvents(limit = 100): Promise<{
  processed: number;
  failed:    number;
  skipped:   number;
}> {
  const { data: pending, error } = await supabase
    .from("events")
    .select("id, event_type, aggregate_id, aggregate_type, amount, transaction_id, created_at")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
    .limit(limit);

  if (error) {
    console.error("[EVENT_PROCESSOR] Failed to fetch pending events:", error.message);
    return { processed: 0, failed: 0, skipped: 0 };
  }

  if (!pending || pending.length === 0) {
    return { processed: 0, failed: 0, skipped: 0 };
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
    return { processed: 0, failed: pending.length, skipped: 0 };
  }

  const processed = (updated ?? []).length;
  // Some events may have been concurrently processed by another instance — count as skipped
  const skipped   = pending.length - processed;

  if (processed > 0) {
    console.log(`[EVENT_PROCESSOR] Processed ${processed} events${skipped > 0 ? ` (${skipped} skipped — already processed)` : ""}`);
  }

  return { processed, failed: 0, skipped };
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

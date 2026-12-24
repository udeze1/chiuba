import { supabase } from "../../src/lib/supabase";
import { processNotificationQueue } from "../../src/lib/notificationQueue";

// The shared test project can hold an older backlog, so one pass of the queue
// may not reach a given delivery. Drain until that delivery has left `queued`.
export async function drainUntilProcessed(deliveryId: string, maxRounds = 15): Promise<void> {
  for (let i = 0; i < maxRounds; i++) {
    await processNotificationQueue(100);
    const { data } = await supabase.from("notification_deliveries").select("status").eq("id", deliveryId).maybeSingle();
    if (data?.status !== "queued") return;
  }
}

// Drain until none of THIS notification's deliveries is still due (queued, or failed with a
// retry time that has arrived). One pass of processNotificationQueue(50) only reaches this
// notification if fewer than 50 older deliveries are waiting ahead of it, which is not true
// on a shared project that has accumulated a backlog.
export async function drainNotification(notificationId: string, maxRounds = 15): Promise<void> {
  for (let i = 0; i < maxRounds; i++) {
    await processNotificationQueue(100);
    const { data } = await supabase.from("notification_deliveries").select("status, next_retry_at").eq("notification_id", notificationId);
    const due = (data ?? []).some((d) => d.status === "queued" || (d.status === "failed" && d.next_retry_at && new Date(d.next_retry_at as string) <= new Date()));
    if (!due) return;
  }
}

// A pinned daytime WAT instant, so quiet hours never defer a High-tier send.
export const DAYTIME_WAT = new Date("2026-07-10T10:00:00.000Z");

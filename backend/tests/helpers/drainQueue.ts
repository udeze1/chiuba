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

// A pinned daytime WAT instant, so quiet hours never defer a High-tier send.
export const DAYTIME_WAT = new Date("2026-07-10T10:00:00.000Z");

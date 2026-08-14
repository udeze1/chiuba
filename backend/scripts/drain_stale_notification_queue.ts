/**
 * CHiUBA — Test-data hygiene: drain the accumulated notification_deliveries
 * backlog through the REAL, existing dispatch/expiry logic (notificationQueue.ts).
 *
 * Does NOT delete or fabricate anything — every row is processed through the
 * actual production processNotificationQueue()/dispatchOne() path. Rows past
 * their tier's real expiryHours window (max 168h/7 days) correctly resolve to
 * "expired" or "dead_letter" via that existing logic; nothing here invents a
 * new terminal state. Confirmed live before running: the oldest backlog row
 * was 22d23h old, older than every tier's expiry window (critical 72h, high
 * 24h, normal 12h, low 168h) — so this is expected to resolve the entire
 * backlog through the real "stale, never delivered" path, not silently hide it.
 *
 * Root cause (see docs/KNOWN_TECHNICAL_DEBT.md's "accumulated ZZ_TEST
 * artifacts" entry): a long-idle scheduler across many dev sessions let
 * notification_deliveries accumulate faster than the real 1-minute
 * notification_dispatch job drained it. This script is the one-time catch-up;
 * the existing scheduled job keeps it caught up going forward.
 *
 * Usage: npx ts-node scripts/drain_stale_notification_queue.ts
 */
import path from "path";
import dotenv from "dotenv";
dotenv.config({ path: path.join(__dirname, "../.env") });

import { processNotificationQueue } from "../src/lib/notificationQueue";

async function main() {
  let totalDispatched = 0, totalRetried = 0, totalDeadLettered = 0, totalExpired = 0, totalFailed = 0;
  let round = 0;

  for (;;) {
    round++;
    const result = await processNotificationQueue(1000);
    const roundTotal = result.dispatched + result.retried + result.deadLettered + result.expired + result.failed;
    console.log(`[DRAIN] round ${round}: dispatched=${result.dispatched} retried=${result.retried} dead_lettered=${result.deadLettered} expired=${result.expired} failed=${result.failed}`);

    totalDispatched += result.dispatched;
    totalRetried += result.retried;
    totalDeadLettered += result.deadLettered;
    totalExpired += result.expired;
    totalFailed += result.failed;

    // Stop once a round processes nothing (queue caught up) or after a safety cap.
    if (roundTotal === 0 || round >= 20) break;
  }

  console.log(`[DRAIN] Done after ${round} round(s). Totals: dispatched=${totalDispatched} retried=${totalRetried} dead_lettered=${totalDeadLettered} expired=${totalExpired} failed=${totalFailed}`);
}

main().catch(err => {
  console.error("[DRAIN] Unhandled error:", err);
  process.exit(1);
});

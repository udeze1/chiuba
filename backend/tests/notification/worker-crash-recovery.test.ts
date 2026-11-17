import { describe, it, expect, afterEach, vi } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { processNotificationQueue } from "../../src/lib/notificationQueue";
import { createTestUser } from "../helpers/testUser";

// Covers: worker crash recovery. There's no per-batch transaction wrapping
// processNotificationQueue's loop (each row is dispatched and persisted
// independently) — which is exactly what makes "crash mid-batch" safe: a
// crash after N of M rows just leaves the other M-N rows sitting in
// `queued`, indistinguishable from never having been picked up. The next
// invocation (worker restart, or next cron tick) picks them up again with
// no special recovery step needed. Simulated here by calling the queue
// processor repeatedly with a limit smaller than the number of due rows,
// standing in for "the process only got partway through before dying."
describe("Worker crash recovery", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("eventually dispatches every queued delivery across several small, interrupted runs, with no duplicates and no loss", { timeout: 900_000 }, async () => {
    // createTestUser() derives its phone number from Date.now(), and the
    // occurrenceKey below feeds the dedup_key unique constraint — both
    // need a real, advancing clock for uniqueness across repeated runs.
    // Captured/run before time gets pinned below.
    const user = await createTestUser("crash-recovery", { withPhone: true, withDeviceToken: true });
    const uniqueSuffix = Date.now();

    // MM-01 is High tier — it does NOT bypass quiet hours (only Critical
    // does, see quiet-hours.test.ts), so generating it during a real
    // 9pm-7am WAT window would defer delivery instead of dispatching it —
    // real, correct behavior this test isn't exercising, just colliding
    // with. Pinned to a known daytime WAT instant (same technique and
    // reference instant as quiet-hours.test.ts's own "does not defer during
    // the day" case) so this test's outcome never depends on when the suite
    // happens to run. toFake: ["Date"] only — real timers stay real, so
    // Supabase network calls still resolve normally.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-10T10:00:00.000Z")); // 11:00 WAT — daytime

    // 2 independent High-tier notifications. High is a ladder tier, so each
    // only creates ONE delivery row (push/primary) up front — with a device
    // token on file it dispatches on the first attempt, keeping this test's
    // total round-trip count (and therefore run time against a real
    // Supabase project) small while still exercising a real multi-row queue.
    const notificationIds: string[] = [];
    const deliveryIds: string[] = [];
    for (let i = 0; i < 2; i++) {
      const result = await generateNotification({
        userId: user.userId,
        canonicalEventId: "MM-01",
        occurrenceKey: `crash-recovery-${uniqueSuffix}-${i}`,
        templateVariables: { amount: "10" },
      });
      expect(result.outcome).toBe("generated");
      if (result.outcome !== "generated") continue;
      notificationIds.push(result.notificationId);
      deliveryIds.push(...result.deliveryIds); // one push delivery per notification
    }

    // Simulate a worker that only ever processes 1 row before "crashing" —
    // poll with limit=1 until this test's own rows are all terminal. Bounded
    // generously since processNotificationQueue scans the whole table (other
    // test files' due rows may interleave and consume some calls too).
    // The queue is strict FIFO and a one-row run takes the OLDEST due row, so this test's rows are reached only after every older due row. The bound therefore scales with the
    // number of due rows ahead of them (measured here) instead of a fixed 20: a fixed bound made the test fail with ~270 older rows queued (2026-11-12), although the property
    // under test (interrupted runs lose nothing and duplicate nothing) is independent of backlog size. Nothing is deleted or skipped to make room.
    const nowIso = new Date().toISOString();
    const { count: dueAhead } = await supabase.from("notification_deliveries").select("id", { count: "exact", head: true })
      .or(`and(status.eq.queued,next_retry_at.is.null),and(status.eq.queued,next_retry_at.lte.${nowIso}),and(status.eq.failed,next_retry_at.lte.${nowIso})`);
    let allTerminal = false;
    for (let i = 0; i < (dueAhead ?? 0) + deliveryIds.length + 20 && !allTerminal; i++) {
      await processNotificationQueue(1);
      const { data: check } = await supabase.from("notification_deliveries").select("status").in("id", deliveryIds);
      allTerminal = (check ?? []).every((d) => d.status === "sent" || d.status === "delivered");
    }

    const { data: deliveries } = await supabase
      .from("notification_deliveries")
      .select("id, status")
      .in("id", deliveryIds);

    // Every delivery reached a terminal, dispatched state — nothing was
    // left behind by the "interrupted" small-batch runs.
    for (const d of deliveries ?? []) {
      expect(["sent", "delivered"]).toContain(d.status);
    }

    // A further run must never touch these rows again — already-dispatched
    // deliveries stay exactly as they are (status, sent_at unchanged), not
    // re-picked-up or re-processed a second time. Scoped to this test's own
    // delivery IDs rather than the queue's global dispatched count, since
    // processNotificationQueue scans the whole table and other test files'
    // in-flight rows are outside this test's control.
    const before = await supabase.from("notification_deliveries").select("id, sent_at").in("id", deliveryIds);
    await processNotificationQueue(50);
    const after = await supabase.from("notification_deliveries").select("id, status, sent_at").in("id", deliveryIds);

    for (const d of after.data ?? []) {
      expect(["sent", "delivered"]).toContain(d.status);
      const originalSentAt = before.data?.find((b) => b.id === d.id)?.sent_at;
      expect(d.sent_at).toBe(originalSentAt); // untouched by the extra run
    }
  });
});

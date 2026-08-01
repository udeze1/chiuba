import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { processNotificationQueue } from "../../src/lib/notificationQueue";
import { createTestUser, type TestUser } from "../helpers/testUser";

// Covers: expiry (Section 8 tier table). There's no expires_at column —
// expiry is computed from notifications.created_at + the tier's expiryHours
// at dispatch time — so these tests backdate created_at directly (a
// test-only time-travel technique; no production code path ever does this,
// which was independently verified in the immutability audit).
describe("Expiry", () => {
  let user: TestUser;

  beforeAll(async () => {
    user = await createTestUser("expiry", { withPhone: true, withDeviceToken: true });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("marks a Normal-tier notification's deliveries expired and closes it out as completed once its 12h window has passed", async () => {
    // MM-03 is Normal tier — it does NOT bypass quiet hours (only Critical
    // does, see quiet-hours.test.ts), so generating it during a real 9pm-7am
    // WAT window would defer its deliveries (next_retry_at set to next 7am
    // WAT) and processNotificationQueue() below would correctly refuse to
    // pick them up — a real, deterministic behavior this test isn't
    // exercising, just colliding with. Pinned to a known daytime WAT instant
    // (same technique and same reference instant as quiet-hours.test.ts's
    // own "does not defer during the day" case) so this test's outcome
    // never depends on when the suite happens to run.
    // Captured before time gets pinned — occurrenceKey feeds the dedup_key
    // unique constraint, so it needs a real, advancing value or a repeated
    // run against the same fake instant would collide with itself.
    const uniqueSuffix = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] }); // real timers stay real, so Supabase network calls still resolve
    vi.setSystemTime(new Date("2026-07-10T10:00:00.000Z")); // 11:00 WAT — daytime

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-03", // normal tier, mirrored: in_app + push, expiryHours: 12
      occurrenceKey: `expiry-normal-${uniqueSuffix}`,
      templateVariables: { amount: "50", recipient_name: "Test" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    // Backdate 20 hours — past the 12h Normal-tier window.
    await supabase
      .from("notifications")
      .update({ created_at: new Date(Date.now() - 20 * 3600_000).toISOString() })
      .eq("id", result.notificationId);

    // Both deliveries (in_app, push) become due in the same pass since
    // neither has a future next_retry_at.
    await processNotificationQueue(50);

    const { data: deliveries } = await supabase
      .from("notification_deliveries")
      .select("status, failed_reason")
      .in("id", result.deliveryIds);

    for (const d of deliveries ?? []) {
      expect(d.status).toBe("failed");
      expect(d.failed_reason).toMatch(/expired/);
    }

    const { data: notification } = await supabase
      .from("notifications")
      .select("status")
      .eq("id", result.notificationId)
      .maybeSingle();
    expect(notification?.status).toBe("completed");
  });

  it("dead-letters a Critical-tier notification that expires without ever confirming delivery", async () => {
    // Fresh user with no device token and no phone — every channel this
    // notification could ever reach is genuinely unreachable, so expiry is
    // the only way it resolves; ops must be able to see it, per Section 9
    // Rule 3, rather than the decision quietly disappearing.
    const unreachable = await createTestUser("expiry-critical", { withPhone: false, withDeviceToken: false });

    const result = await generateNotification({
      userId: unreachable.userId,
      canonicalEventId: "MM-08", // critical tier, expiryHours: 72
      occurrenceKey: `expiry-critical-${Date.now()}`,
      templateVariables: { amount: "12,000" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    await supabase
      .from("notifications")
      .update({ created_at: new Date(Date.now() - 80 * 3600_000).toISOString() }) // past 72h
      .eq("id", result.notificationId);

    await processNotificationQueue(50);

    const { data: notification } = await supabase
      .from("notifications")
      .select("status")
      .eq("id", result.notificationId)
      .maybeSingle();
    expect(notification?.status).toBe("dead_letter");

    const { data: deadLetter } = await supabase
      .from("notification_dead_letter")
      .select("final_failure_reason")
      .eq("notification_id", result.notificationId)
      .maybeSingle();
    expect(deadLetter?.final_failure_reason).toMatch(/expired/);
  });
});

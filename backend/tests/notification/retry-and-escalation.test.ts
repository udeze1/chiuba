import { describe, it, expect, beforeAll, afterEach, vi } from "vitest";
import { supabase } from "../../src/lib/supabase";
import { generateNotification } from "../../src/lib/notificationDecisionEngine";
import { processNotificationQueue } from "../../src/lib/notificationQueue";
import { notificationProviders } from "../../src/lib/notificationProviders";
import { createTestUser, type TestUser } from "../helpers/testUser";

async function makeDue(deliveryId: string) {
  await supabase.from("notification_deliveries").update({ next_retry_at: new Date(Date.now() - 1000).toISOString() }).eq("id", deliveryId);
}

describe("Retry logic, multi-channel escalation, and dead-letter", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("schedules same-channel backoff on a real send failure, then succeeds on the retried attempt", async () => {
    // createTestUser() derives its phone number from Date.now(), and the
    // occurrenceKey below feeds the dedup_key unique constraint — both need
    // a real, advancing clock for uniqueness across repeated runs. Captured
    // before time gets pinned, so the fake instant used for quiet-hours
    // purposes below never collides two runs against each other.
    const user = await createTestUser("retry", { withPhone: true, withDeviceToken: true });
    const uniqueSuffix = Date.now();

    // MM-01 is High tier — it does NOT bypass quiet hours (only Critical
    // does, see quiet-hours.test.ts), so generating it during a real
    // 9pm-7am WAT window would defer its delivery instead of dispatching it
    // immediately, which is what this test actually wants to exercise.
    // Pinned to a known daytime WAT instant (same technique and reference
    // instant as quiet-hours.test.ts's own "does not defer during the day"
    // case) so this test's outcome never depends on when the suite runs.
    // toFake: ["Date"] only — real timers stay real, so Supabase network
    // calls and the mocked provider promise still resolve normally.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-07-10T10:00:00.000Z")); // 11:00 WAT — daytime

    // Mocking the provider's send function is exercising the Provider
    // Abstraction seam itself (Section 3 — "one interface, swappable
    // implementation"), not implementing a real integration.
    const spy = vi.spyOn(notificationProviders, "sendPush").mockResolvedValueOnce({
      success: false,
      providerReference: null,
      status: "failed",
      failedReason: "mock provider failure (retry-logic test)",
    });

    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-01", // high tier — push primary, retryDelaysSeconds: [300, 1800]
      occurrenceKey: `retry-backoff-${uniqueSuffix}`,
      templateVariables: { amount: "60" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    await processNotificationQueue(50); // first attempt — fails via the mock above

    const { data: afterFirst } = await supabase
      .from("notification_deliveries")
      .select("status, attempt_number, next_retry_at, failed_reason")
      .eq("id", result.deliveryIds[0])
      .maybeSingle();
    expect(afterFirst?.status).toBe("failed");
    expect(afterFirst?.attempt_number).toBe(2); // incremented for the next attempt
    expect(afterFirst?.next_retry_at).not.toBeNull(); // scheduled ~300s out
    expect(afterFirst?.failed_reason).toMatch(/mock provider failure/);
    expect(spy).toHaveBeenCalledTimes(1);

    // Real provider (mock-mode, always succeeds) takes over for the retried attempt.
    await makeDue(result.deliveryIds[0]);
    await processNotificationQueue(50);

    const { data: afterRetry } = await supabase
      .from("notification_deliveries")
      .select("status, sent_at")
      .eq("id", result.deliveryIds[0])
      .maybeSingle();
    expect(afterRetry?.status).toBe("sent");
    expect(afterRetry?.sent_at).not.toBeNull();
  });

  it("escalates push → sms → whatsapp in order, one role at a time, once each role's retries are exhausted", async () => {
    const spy = vi.spyOn(notificationProviders, "sendPush").mockResolvedValue({
      success: false,
      providerReference: null,
      status: "failed",
      failedReason: "mock provider failure (escalation test)",
    });

    const user = await createTestUser("escalate", { withPhone: true, withDeviceToken: true });
    const result = await generateNotification({
      userId: user.userId,
      canonicalEventId: "MM-08", // critical tier — push → sms → whatsapp, retryDelaysSeconds: [30,120,600]
      occurrenceKey: `escalate-${Date.now()}`,
      templateVariables: { amount: "20,000" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    // Critical's push ladder is 4 attempts (3 retries + initial). Drain it.
    for (let i = 0; i < 4; i++) {
      await processNotificationQueue(50);
      const { data: pushRow } = await supabase
        .from("notification_deliveries")
        .select("status, next_retry_at")
        .eq("id", result.deliveryIds[0])
        .maybeSingle();
      if (pushRow?.status === "failed" && pushRow.next_retry_at) {
        await supabase.from("notification_deliveries").update({ next_retry_at: new Date(Date.now() - 1000).toISOString() }).eq("id", result.deliveryIds[0]);
      }
    }

    // The drain loop above only exhausts push's own ladder — the sms row
    // escalateToNextRole creates on that final attempt is a fresh `queued`
    // row that still needs its own pass to actually dispatch.
    await processNotificationQueue(50);

    // Push should now be permanently failed, and a secondary/sms row should
    // have been created by escalateToNextRole — not a simultaneous sibling
    // created back at generateNotification() time.
    const { data: allDeliveries } = await supabase
      .from("notification_deliveries")
      .select("channel, channel_role, status")
      .eq("notification_id", result.notificationId)
      .order("created_at", { ascending: true });

    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(4); // exhausted push's own retry ladder
    const pushDelivery = allDeliveries?.find((d) => d.channel_role === "primary");
    expect(pushDelivery?.channel).toBe("push");
    expect(pushDelivery?.status).toBe("failed");

    const smsDelivery = allDeliveries?.find((d) => d.channel_role === "secondary");
    expect(smsDelivery?.channel).toBe("sms");
    // sms has a real target (test user has a phone) and no mock failure —
    // it should dispatch successfully once picked up.
    expect(smsDelivery?.status).toBe("sent");

    // No escalation channel row should exist — secondary succeeded, so the
    // ladder never needed to go further.
    const escalationDelivery = allDeliveries?.find((d) => d.channel_role === "escalation");
    expect(escalationDelivery).toBeUndefined();
  });

  it("dead-letters a Critical notification once every role in the ladder is unreachable", async () => {
    const unreachable = await createTestUser("deadletter", { withPhone: false, withDeviceToken: false });
    const result = await generateNotification({
      userId: unreachable.userId,
      canonicalEventId: "MM-08", // critical: push → sms → whatsapp — all three resolve to no target here
      occurrenceKey: `deadletter-${Date.now()}`,
      templateVariables: { amount: "5,000" },
    });
    expect(result.outcome).toBe("generated");
    if (result.outcome !== "generated") return;

    // "No target" escalates immediately (no retry delay), so 3 passes walks
    // the whole ladder: push (no target) → sms (no target) → whatsapp (no target) → exhausted.
    await processNotificationQueue(50);
    await processNotificationQueue(50);
    await processNotificationQueue(50);

    const { data: notification } = await supabase
      .from("notifications")
      .select("status")
      .eq("id", result.notificationId)
      .maybeSingle();
    expect(notification?.status).toBe("dead_letter");

    const { data: allDeliveries } = await supabase
      .from("notification_deliveries")
      .select("channel_role, status, failed_reason")
      .eq("notification_id", result.notificationId);

    const roles = (allDeliveries ?? []).map((d) => d.channel_role).sort();
    expect(roles).toEqual(["escalation", "primary", "secondary"]);
    for (const d of allDeliveries ?? []) {
      expect(d.status).toBe("failed");
      expect(d.failed_reason).toMatch(/no delivery target/);
    }
  });
});
